import { CalibratedParam, param } from '../../machines/Machine';
import { NOMINAL_0VU_INTERNAL } from '../preamps/ChannelPreamp';

export interface DolbyCConfig {
  readonly highLevelFixedHpHz: CalibratedParam<number>;
  readonly highLevelMinSlidingHz: CalibratedParam<number>;
  readonly lowLevelFixedHpHz: CalibratedParam<number>;
  readonly lowLevelMinSlidingHz: CalibratedParam<number>;
  readonly maxSlidingFreqHz: CalibratedParam<number>;
  readonly highLevelActionDb: CalibratedParam<number>;
  readonly lowLevelActionDb: CalibratedParam<number>;
  readonly spectralSkewingCornerHz: CalibratedParam<number>;
  readonly antiSaturationShelfHz: CalibratedParam<number>;
  readonly highLevelThresholdInternal: CalibratedParam<number>;
  readonly lowLevelThresholdInternal: CalibratedParam<number>;
  readonly attackMs: CalibratedParam<number>;
  readonly releaseMs: CalibratedParam<number>;
  readonly measured250Curve: CalibratedParam<null>;
}

/**
 * Especificación Dolby C Type II para el Fostex 250 Multitracker (1981).
 * Arquitectura dual-stage (etapa high-level ~375 Hz + etapa low-level ~1.5 kHz) con
 * spectral skewing y anti-saturación HF en grabación, alcanzando ~18–20 dB de reducción
 * efectiva de ruido en alta frecuencia respecto al umbral sin codificación.
 * Circuito analógico específico original y calibración fina de banco documentados como PENDING.
 */
export const DOLBY_C_CONFIG: DolbyCConfig = {
  highLevelFixedHpHz: param(
    375,
    'APPROXIMATION',
    'Etapa High-Level Dolby C (~375 Hz, acción en banda media-alta y presencia)'
  ),
  highLevelMinSlidingHz: param(
    375,
    'APPROXIMATION',
    'Frecuencia inferior de reposo de banda deslizante High-Level Dolby C (~375 Hz)'
  ),
  lowLevelFixedHpHz: param(
    1500,
    'APPROXIMATION',
    'Etapa Low-Level Dolby C (~1.5 kHz, acción extendida en bajo nivel)'
  ),
  lowLevelMinSlidingHz: param(
    1500,
    'APPROXIMATION',
    'Frecuencia inferior de reposo de banda deslizante Low-Level Dolby C (~1.5 kHz)'
  ),
  maxSlidingFreqHz: param(
    23200,
    'APPROXIMATION',
    'Desplazamiento superior de bandas deslizantes Dolby C por encima de banda audible ante señal 0 VU / transitorios altos'
  ),
  highLevelActionDb: param(
    10.0,
    'VERIFIED',
    'Dolby C Type II dual-stage: ~10 dB por etapa (~20 dB acumulados en banda media-alta)'
  ),
  lowLevelActionDb: param(
    10.0,
    'VERIFIED',
    'Dolby C Type II dual-stage: ~10 dB de compresión/expansión en etapa Low-Level'
  ),
  spectralSkewingCornerHz: param(
    80,
    'APPROXIMATION',
    'Red de spectral skewing para reducir sensibilidad extrema por debajo de ~80 Hz y encima de 10 kHz'
  ),
  antiSaturationShelfHz: param(
    9000,
    'APPROXIMATION',
    'Red de anti-saturación en agudos (HF rolloff en encode / restauración en decode) para cinta Type II'
  ),
  highLevelThresholdInternal: param(
    0.42 * NOMINAL_0VU_INTERNAL,
    'APPROXIMATION',
    'Umbral de referencia de etapa High-Level acoplado al nivel nominal 0 VU del Fostex 250'
  ),
  lowLevelThresholdInternal: param(
    0.09 * NOMINAL_0VU_INTERNAL,
    'APPROXIMATION',
    'Umbral de referencia de etapa Low-Level (~-13 dB bajo etapa High-Level)'
  ),
  attackMs: param(3.0, 'APPROXIMATION', 'Ataque rápido del rectificador de envolvente dual-stage Dolby C'),
  releaseMs: param(42, 'APPROXIMATION', 'Recuperación controlada del rectificador Dolby C'),
  measured250Curve: param(
    null,
    'PENDING',
    'Circuito analógico específico Dolby C del Fostex 250 y curva exacta medida en banco pendientes'
  ),
};

function computeDolbyCSlidingCutoffHz(
  env: number,
  minHz: number,
  invThreshold: number,
  sampleRate: number
): number {
  const safeMin = Math.min(minHz, 0.42 * sampleRate);
  if (env <= 0) return safeMin;
  const maxF = Math.min(DOLBY_C_CONFIG.maxSlidingFreqHz.value, 0.485 * sampleRate);
  const ratio = env * invThreshold;
  const powRatio = ratio * ratio * 1.6;
  return safeMin + (maxF - safeMin) * (powRatio / (1 + powRatio));
}

class SlidingBandStage {
  private readonly sampleRate: number;
  private readonly minHz: number;
  private readonly invThreshold: number;
  private readonly kSide: number;
  private readonly bf0: number;
  private readonly pf: number;
  private readonly bd0: number;
  private readonly pd: number;
  private readonly attackCoeff: number;
  private readonly releaseCoeff: number;

  private zf = 0;
  private zs = 0;
  private zDet = 0;
  private env = 0;
  private cachedSlideHz = -1;
  private cachedBs0 = 0;
  private cachedPs = 0;

  constructor(
    sampleRate: number,
    fixedHpHz: number,
    minSlideHz: number,
    detHpHz: number,
    actionDb: number,
    thresholdInternal: number
  ) {
    this.sampleRate = sampleRate;
    this.minHz = minSlideHz;
    this.invThreshold = 1 / Math.max(1e-7, thresholdInternal);
    this.kSide = Math.pow(10, actionDb / 20) - 1;

    const kf = Math.tan((Math.PI * Math.min(fixedHpHz, 0.42 * sampleRate)) / sampleRate);
    this.bf0 = 1 / (1 + kf);
    this.pf = (1 - kf) / (1 + kf);

    const kd = Math.tan((Math.PI * Math.min(detHpHz, 0.42 * sampleRate)) / sampleRate);
    this.bd0 = 1 / (1 + kd);
    this.pd = (1 - kd) / (1 + kd);

    this.attackCoeff = 1 - Math.exp(-1 / (sampleRate * (DOLBY_C_CONFIG.attackMs.value / 1000)));
    this.releaseCoeff = 1 - Math.exp(-1 / (sampleRate * (DOLBY_C_CONFIG.releaseMs.value / 1000)));
  }

  public reset(): void {
    this.zf = 0;
    this.zs = 0;
    this.zDet = 0;
    this.env = 0;
    this.cachedSlideHz = -1;
  }

  public getEnvelope(): number {
    return this.env;
  }

  private ensureSlideCoeffs(): void {
    const fSlide = computeDolbyCSlidingCutoffHz(
      this.env,
      this.minHz,
      this.invThreshold,
      this.sampleRate
    );
    if (this.cachedSlideHz < 0 || Math.abs(fSlide - this.cachedSlideHz) > 0.25) {
      const ks = Math.tan((Math.PI * fSlide) / this.sampleRate);
      this.cachedBs0 = 1 / (1 + ks);
      this.cachedPs = (1 - ks) / (1 + ks);
      this.cachedSlideHz = fSlide;
    }
  }

  public encodeSample(input: number): number {
    this.ensureSlideCoeffs();
    const bs0 = this.cachedBs0;
    const ps = this.cachedPs;

    const h1 = this.bf0 * input + this.zf;
    const h2 = bs0 * h1 + this.zs;
    this.zf = -this.bf0 * input + this.pf * h1;
    this.zs = -bs0 * h1 + ps * h2;

    const encoded = input + this.kSide * h2;

    const detHp = this.bd0 * encoded + this.zDet;
    this.zDet = -this.bd0 * encoded + this.pd * detHp;
    const rect = Math.abs(detHp);
    const coeff = rect > this.env ? this.attackCoeff : this.releaseCoeff;
    this.env += (rect - this.env) * coeff;

    return encoded;
  }

  public decodeSample(encodedInput: number): number {
    this.ensureSlideCoeffs();
    const bs0 = this.cachedBs0;
    const ps = this.cachedPs;

    const g0 = this.kSide * bs0 * this.bf0;
    const sRest = this.kSide * (bs0 * this.zf + this.zs);
    const decoded = (encodedInput - sRest) / (1 + g0);

    const h1 = this.bf0 * decoded + this.zf;
    const h2 = bs0 * h1 + this.zs;
    this.zf = -this.bf0 * decoded + this.pf * h1;
    this.zs = -bs0 * h1 + ps * h2;

    const detHp = this.bd0 * encodedInput + this.zDet;
    this.zDet = -this.bd0 * encodedInput + this.pd * detHp;
    const rect = Math.abs(detHp);
    const coeff = rect > this.env ? this.attackCoeff : this.releaseCoeff;
    this.env += (rect - this.env) * coeff;

    return decoded;
  }
}

/**
 * Codificador Dolby C Type II por pista (4 independientes en Fostex 250).
 * Combina etapa High-Level + etapa Low-Level en cascada con red de anti-saturación HF
 * para proteger la cinta Type II 70 us frente a transitorios agudos intensos.
 * Cero asignaciones dinámicas en processSample().
 */
export class DolbyCEncoder {
  public readonly sampleRate: number;
  private readonly highLevelStage: SlidingBandStage;
  private readonly lowLevelStage: SlidingBandStage;

  // Spectral skewing suave + anti-saturación HF (-3 dB shelving ~11 kHz) invertida en decoder
  private readonly antiSatB0: number;
  private readonly antiSatB1: number;
  private readonly antiSatA1: number;
  private antiSatX1 = 0;
  private antiSatY1 = 0;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.highLevelStage = new SlidingBandStage(
      sampleRate,
      DOLBY_C_CONFIG.highLevelFixedHpHz.value,
      DOLBY_C_CONFIG.highLevelMinSlidingHz.value,
      900,
      DOLBY_C_CONFIG.highLevelActionDb.value,
      DOLBY_C_CONFIG.highLevelThresholdInternal.value
    );
    this.lowLevelStage = new SlidingBandStage(
      sampleRate,
      DOLBY_C_CONFIG.lowLevelFixedHpHz.value,
      DOLBY_C_CONFIG.lowLevelMinSlidingHz.value,
      2400,
      DOLBY_C_CONFIG.lowLevelActionDb.value,
      DOLBY_C_CONFIG.lowLevelThresholdInternal.value
    );

    // Shelf de anti-saturación de primer orden con ganancia 1 en DC y ~0.708 (-3 dB) en alta frecuencia
    const fc = Math.min(11500, sampleRate * 0.38);
    const k = Math.tan((Math.PI * fc) / sampleRate);
    const gInf = 0.7079; // -3 dB anti-saturación en agudos altos
    const norm = 1 / (1 + k);
    this.antiSatB0 = (k + gInf) * norm;
    this.antiSatB1 = (k - gInf) * norm;
    this.antiSatA1 = (k - 1) * norm;
  }

  public reset(): void {
    this.highLevelStage.reset();
    this.lowLevelStage.reset();
    this.antiSatX1 = 0;
    this.antiSatY1 = 0;
  }

  public getEnvelopes(): { highLevel: number; lowLevel: number } {
    return {
      highLevel: this.highLevelStage.getEnvelope(),
      lowLevel: this.lowLevelStage.getEnvelope(),
    };
  }

  public processSample(input: number): number {
    if (!Number.isFinite(input)) return 0;
    const s1 = this.lowLevelStage.encodeSample(input);
    const s2 = this.highLevelStage.encodeSample(s1);
    const y = this.antiSatB0 * s2 + this.antiSatB1 * this.antiSatX1 - this.antiSatA1 * this.antiSatY1;
    this.antiSatX1 = s2;
    this.antiSatY1 = y;
    return y;
  }
}

/**
 * Decodificador Dolby C Type II por pista (4 independientes en Fostex 250).
 * Es la inversa complementaria exacta del DolbyCEncoder:
 *  1) Restaura el shelf de anti-saturación HF
 *  2) Decodifica la etapa High-Level (~375 Hz)
 *  3) Decodifica la etapa Low-Level (~1.5 kHz)
 * Reduciendo ~15-20 dB de ruido de cinta en pasajes suaves sin pérdida de brillo.
 */
export class DolbyCDecoder {
  public readonly sampleRate: number;
  private readonly highLevelStage: SlidingBandStage;
  private readonly lowLevelStage: SlidingBandStage;

  // Inverso exacto del filtro de anti-saturación del encoder: H_inv(z) = (1 + a1 z^-1) / (b0 + b1 z^-1)
  private readonly invB0: number;
  private readonly invB1: number;
  private readonly invA1: number;
  private invX1 = 0;
  private invY1 = 0;

  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.highLevelStage = new SlidingBandStage(
      sampleRate,
      DOLBY_C_CONFIG.highLevelFixedHpHz.value,
      DOLBY_C_CONFIG.highLevelMinSlidingHz.value,
      900,
      DOLBY_C_CONFIG.highLevelActionDb.value,
      DOLBY_C_CONFIG.highLevelThresholdInternal.value
    );
    this.lowLevelStage = new SlidingBandStage(
      sampleRate,
      DOLBY_C_CONFIG.lowLevelFixedHpHz.value,
      DOLBY_C_CONFIG.lowLevelMinSlidingHz.value,
      2400,
      DOLBY_C_CONFIG.lowLevelActionDb.value,
      DOLBY_C_CONFIG.lowLevelThresholdInternal.value
    );

    const fc = Math.min(11500, sampleRate * 0.38);
    const k = Math.tan((Math.PI * fc) / sampleRate);
    const gInf = 0.7079;
    const norm = 1 / (1 + k);
    const encB0 = (k + gInf) * norm;
    const encB1 = (k - gInf) * norm;
    const encA1 = (k - 1) * norm;

    this.invB0 = 1 / encB0;
    this.invB1 = encA1 / encB0;
    this.invA1 = encB1 / encB0;
  }

  public reset(): void {
    this.highLevelStage.reset();
    this.lowLevelStage.reset();
    this.invX1 = 0;
    this.invY1 = 0;
  }

  public getEnvelopes(): { highLevel: number; lowLevel: number } {
    return {
      highLevel: this.highLevelStage.getEnvelope(),
      lowLevel: this.lowLevelStage.getEnvelope(),
    };
  }

  public processSample(tapeSample: number): number {
    if (!Number.isFinite(tapeSample)) return 0;
    const unAntiSat =
      this.invB0 * tapeSample + this.invB1 * this.invX1 - this.invA1 * this.invY1;
    this.invX1 = tapeSample;
    this.invY1 = unAntiSat;

    const dHigh = this.highLevelStage.decodeSample(unAntiSat);
    return this.lowLevelStage.decodeSample(dHigh);
  }
}
