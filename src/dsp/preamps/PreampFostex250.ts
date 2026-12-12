import type { PreampHardwareConfig } from '../../machines/MachineHardwareConfig';
import { ChannelPreamp, NOMINAL_0VU_INTERNAL } from './ChannelPreamp';

/**
 * Preamplificador específico del Fostex 250 Multitracker (1981).
 *
 * Comportamiento eléctrico documentado:
 *  - Entrada frontal MIC/LINE desbalanceada de alta impedancia (50 kΩ).
 *  - Ganancia unitaria en posición LINE (TRIM = 0 dB, nominal -10 dBV = 0.316 V RMS).
 *  - Rango continuo de TRIM de 0 dB a +50 dB hacia sensibilidad MIC (-60 dBV = 1 mV RMS).
 *  - Cuando el selector de entrada está en TAPE, el preamplificador y su TRIM quedan
 *    completamente inactivos (entrada TAPE nominal -10 dBV directa al mezclador).
 *  - Techo máximo de entrada MIC/LINE: +12 dBV (~3.98 V RMS, +22 dB sobre 0 VU).
 *  - La topología interna completa y componentes discretos/op-amp exactos permanecen
 *    honestamente documentados como PENDING hasta verificación de esquemático original.
 */
export class PreampFostex250 implements ChannelPreamp {
  public readonly topology = 'fostex-250-mic-line' as const;

  private readonly sampleRate: number;
  private readonly trimRangeDb: number;
  private readonly hasOlLed: boolean;
  private readonly overloadThreshold: number;
  private readonly railLimit: number;
  private readonly harmonicColor: number;
  private readonly postStageNoiseRms: number;
  private readonly inputReferredNoiseRms: number;

  private trimDb = 0;
  private trimLinear = 1.0;
  private targetTrimLinear = 1.0;
  private overloadHoldSamples = 0;
  private overloadActive = false;
  private noiseSeed = 1981250;

  // Acoplamiento AC limpio de entrada (~0.5 Hz) y salida (~0.3 Hz)
  private readonly inHpfB0: number;
  private readonly inHpfB1: number;
  private readonly inHpfA1: number;
  private inHpfX1 = 0;
  private inHpfY1 = 0;

  private readonly outHpfB0: number;
  private readonly outHpfB1: number;
  private readonly outHpfA1: number;
  private outHpfX1 = 0;
  private outHpfY1 = 0;

  constructor(sampleRate: number, preampConfig: PreampHardwareConfig) {
    this.sampleRate = sampleRate;
    this.trimRangeDb = preampConfig.trimRangeDb.value;
    this.hasOlLed = preampConfig.hasOverloadLed === true;
    this.overloadThreshold =
      NOMINAL_0VU_INTERNAL * Math.pow(10, preampConfig.overloadLedAboveNominalDb.value / 20);
    // Máximo +12 dBV respecto a nominal -10 dBV (0.316 V RMS)
    this.railLimit =
      NOMINAL_0VU_INTERNAL *
      (preampConfig.maxInputVolts.value / Math.max(1e-6, preampConfig.lineNominalVolts.value));
    this.harmonicColor = preampConfig.harmonicColor?.value ?? 0.012;
    this.postStageNoiseRms = preampConfig.electronicNoiseInternal?.value ?? 0.000014;
    this.inputReferredNoiseRms = preampConfig.inputReferredNoiseInternal?.value ?? 0.00000015;

    const inCoeffs = this.computeFirstOrderHpf(0.5);
    this.inHpfB0 = inCoeffs.b0;
    this.inHpfB1 = inCoeffs.b1;
    this.inHpfA1 = inCoeffs.a1;

    const outCoeffs = this.computeFirstOrderHpf(0.3);
    this.outHpfB0 = outCoeffs.b0;
    this.outHpfB1 = outCoeffs.b1;
    this.outHpfA1 = outCoeffs.a1;
  }

  private computeFirstOrderHpf(fcHz: number): { b0: number; b1: number; a1: number } {
    const safeFc = Math.max(0.05, Math.min(this.sampleRate * 0.45, fcHz));
    const k = Math.tan((Math.PI * safeFc) / this.sampleRate);
    const norm = 1 / (1 + k);
    return {
      b0: norm,
      b1: -norm,
      a1: (k - 1) * norm,
    };
  }

  public setTrimDb(trimDb: number, immediate = false): void {
    const clampedDb = Math.max(0, Math.min(this.trimRangeDb, Number.isFinite(trimDb) ? trimDb : 0));
    if (clampedDb === this.trimDb && (!immediate || this.trimLinear === this.targetTrimLinear)) {
      return;
    }
    this.trimDb = clampedDb;
    this.targetTrimLinear = Math.pow(10, clampedDb / 20);
    if (immediate) {
      this.trimLinear = this.targetTrimLinear;
    }
  }

  public getTrimDb(): number {
    return this.trimDb;
  }

  public hasHardwareOverloadLed(): boolean {
    return this.hasOlLed;
  }

  public isOverloadLedLit(): boolean {
    return this.hasOlLed && this.overloadActive;
  }

  public reset(): void {
    this.overloadHoldSamples = 0;
    this.overloadActive = false;
    this.inHpfX1 = 0;
    this.inHpfY1 = 0;
    this.outHpfX1 = 0;
    this.outHpfY1 = 0;
  }

  private nextGaussianApproxSample(): number {
    let acc = 0;
    for (let k = 0; k < 3; k++) {
      this.noiseSeed = (this.noiseSeed * 1664525 + 1013904223) >>> 0;
      acc += (this.noiseSeed / 0xffffffff) * 2 - 1;
    }
    return acc;
  }

  private shapeStage(v: number): number {
    const absV = Math.abs(v);
    // Mantiene linealidad estricta hasta ~80% del techo +12 dBV y comprime suavemente al acercarse al límite
    const knee = this.railLimit * 0.82;
    if (absV <= knee) {
      if (this.harmonicColor <= 0 || absV === 0) return v;
      const n = v / this.railLimit;
      // Leve coloración de segundo y tercer orden propia de etapa analógica de principios de los 80
      return v - this.harmonicColor * (n * n * v * 0.14 - 0.04 * n * absV * 0.1);
    }
    const span = Math.max(1e-6, this.railLimit - knee);
    const compressed = knee + span * Math.tanh((absV - knee) / span);
    return v < 0 ? -compressed : compressed;
  }

  public processSample(inputSample: number, applyTrim = true): number {
    if (!Number.isFinite(inputSample)) return 0;

    // En modo TAPE, el TRIM y el preamplificador de micrófono quedan fuera de circuito
    if (!applyTrim) {
      return inputSample;
    }

    if (this.trimLinear !== this.targetTrimLinear) {
      const diff = this.targetTrimLinear - this.trimLinear;
      if (Math.abs(diff) < 1e-13) {
        this.trimLinear = this.targetTrimLinear;
      } else {
        this.trimLinear += diff * 0.015;
      }
    }

    const inCoupled =
      this.inHpfB0 * inputSample + this.inHpfB1 * this.inHpfX1 - this.inHpfA1 * this.inHpfY1;
    this.inHpfX1 = inputSample;
    this.inHpfY1 = inCoupled;

    let inputWithNoise = inCoupled;
    let postNoise = 0;
    if (this.inputReferredNoiseRms > 0 || this.postStageNoiseRms > 0) {
      inputWithNoise += this.nextGaussianApproxSample() * this.inputReferredNoiseRms;
      postNoise = this.nextGaussianApproxSample() * this.postStageNoiseRms;
    }

    const gained = inputWithNoise * this.trimLinear + postNoise;

    if (this.hasOlLed) {
      if (Math.abs(gained) >= this.overloadThreshold) {
        this.overloadHoldSamples = Math.floor(this.sampleRate * 0.25);
        this.overloadActive = true;
      } else if (this.overloadHoldSamples > 0) {
        this.overloadHoldSamples--;
        if (this.overloadHoldSamples === 0) {
          this.overloadActive = false;
        }
      }
    }

    const shaped = this.shapeStage(gained);

    const out = this.outHpfB0 * shaped + this.outHpfB1 * this.outHpfX1 - this.outHpfA1 * this.outHpfY1;
    this.outHpfX1 = shaped;
    this.outHpfY1 = out;
    return out;
  }
}
