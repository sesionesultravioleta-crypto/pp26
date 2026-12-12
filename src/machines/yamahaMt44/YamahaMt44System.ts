import { PROJECT_SAMPLE_RATE } from '../../audio/AudioStandard';
import type { SparseTapeMedium } from '../../cassette/Cassette';
import type { CassetteLengthCode } from '../../cassette/CassetteFormat';
import {
  createDefaultMm30SessionState,
  Mm30CreativeDspHooks,
  Mm30MixerUnit,
  Mm30SessionState,
} from './Mm30MixerUnit';
import { Mt44RecorderUnit } from './Mt44RecorderUnit';
import {
  createDefaultPb44SessionState,
  Pb44AccessoryProcessor,
  Pb44PatchbayUnit,
  Pb44SessionState,
} from './Pb44PatchbayUnit';
import type {
  Mt44RecorderSessionState,
  Mt44RecorderSnapshot,
  YamahaMt44SystemSessionExtension,
} from './YamahaMt44Types';

export interface YamahaMt44CreativeDspHooks extends Mm30CreativeDspHooks {
  /** Inicializa la trama de muestra única en UniversalRoutingEngine. */
  beginSampleFrame?: () => void;
  /** Suma retornos universales (FX A / FX B / Subgrupos) con PDC y ejecuta cadena Master L/R. */
  processUniversalReturnsAndMaster?: (
    stereoInL: number,
    stereoInR: number,
    out: { left: number; right: number },
    preMasterInL?: number,
    preMasterInR?: number,
    preMasterOut?: { left: number; right: number }
  ) => void;
}

export interface YamahaMt44SystemBlockInput {
  micLineIn: readonly [
    Float32Array | null,
    Float32Array | null,
    Float32Array | null,
    Float32Array | null,
  ];
  auxInL?: Float32Array | null;
  auxInR?: Float32Array | null;
  accessory?: Pb44AccessoryProcessor;
  creativeHooks?: YamahaMt44CreativeDspHooks;
}

export interface YamahaMt44SystemBlockOutput {
  stereoOutL: Float32Array;
  stereoOutR: Float32Array;
  preMasterOutL: Float32Array;
  preMasterOutR: Float32Array;
  lineOutL: Float32Array;
  lineOutR: Float32Array;
  channelInputTap: readonly [Float32Array, Float32Array, Float32Array, Float32Array];
  channelInputOverload: readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  mt44LineOut: readonly [Float32Array, Float32Array, Float32Array, Float32Array];
  mm30PhonesL: Float32Array;
  mm30PhonesR: Float32Array;
  mt44PhonesL: Float32Array;
  mt44PhonesR: Float32Array;
  mt44Snapshot: Mt44RecorderSnapshot;
}

/**
 * Conjunto completo **Yamaha Producer Series MT44 System (1983)**.
 *
 * Mantiene los tres equipos electrónicos como componentes estrictamente diferenciados
 * e interconectados a través de las rutas físicas reales del patchbay pasivo PB44:
 *   `MM30` (mezclador 4ch + BBD + EQ 7 bandas)
 *     <--> `PB44` (patchbay pasivo: normalización, selectores TAPE OUT/L/R, Accessory Terminals)
 *     <--> `MT44` (grabador de cassette 4 pistas CM270A + Dolby B/C + CrO2 70 µs)
 */
export class YamahaMt44System {
  public readonly sampleRate: number;
  public readonly mt44: Mt44RecorderUnit;
  public readonly mm30: Mm30MixerUnit;
  public readonly pb44: Pb44PatchbayUnit;

  // Registro de realimentación de 1 muestra para lazos de mezcla/bounce (MT44 -> PB44 -> MM30 -> PB44 -> MT44)
  private readonly prevMt44LineOut: [number, number, number, number] = [0, 0, 0, 0];
  private readonly masterHookScratch = { left: 0, right: 0 };
  private readonly preMasterHookScratch = { left: 0, right: 0 };

  // Buffers de 1 muestra para acoplar muestra a muestra MT44 <-> PB44 <-> MM30 sin asignaciones
  private readonly singleSampleInputs: [
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
  ] = [
    new Float32Array(1),
    new Float32Array(1),
    new Float32Array(1),
    new Float32Array(1),
  ];

  constructor(options?: {
    sampleRate?: number;
    lengthCode?: CassetteLengthCode;
    hasReflectiveFoil?: boolean;
    tapeMedium?: SparseTapeMedium;
  }) {
    this.sampleRate = options?.sampleRate ?? PROJECT_SAMPLE_RATE;
    this.mt44 = new Mt44RecorderUnit({
      sampleRate: this.sampleRate,
      lengthCode: options?.lengthCode ?? 'C-60',
      hasReflectiveFoil: options?.hasReflectiveFoil ?? true,
      tapeMedium: options?.tapeMedium,
    });
    this.mm30 = new Mm30MixerUnit(this.sampleRate);
    this.pb44 = new Pb44PatchbayUnit();
  }

  public reset(): void {
    this.mm30.reset();
    this.prevMt44LineOut.fill(0);
  }

  /**
   * Procesa un bloque completo de N muestras conectando MM30 <-> PB44 <-> MT44 muestra a muestra,
   * permitiendo tanto grabación directa (`TAPE OUT -> MT44`) como submezcla y bounce real
   * (`MT44 pistas 1–3 -> PB44 Replay -> MM30 -> LINE OUT L/R -> PB44 -> MT44 pista 4`).
   */
  public processBlock(
    input: YamahaMt44SystemBlockInput,
    frameCount: number
  ): YamahaMt44SystemBlockOutput {
    const stereoOutL = new Float32Array(frameCount);
    const stereoOutR = new Float32Array(frameCount);
    const preMasterOutL = new Float32Array(frameCount);
    const preMasterOutR = new Float32Array(frameCount);
    const lineOutL = new Float32Array(frameCount);
    const lineOutR = new Float32Array(frameCount);
    const channelInputTap: [Float32Array, Float32Array, Float32Array, Float32Array] = [
      new Float32Array(frameCount),
      new Float32Array(frameCount),
      new Float32Array(frameCount),
      new Float32Array(frameCount),
    ];
    const channelInputOverload: [Uint8Array, Uint8Array, Uint8Array, Uint8Array] = [
      new Uint8Array(frameCount),
      new Uint8Array(frameCount),
      new Uint8Array(frameCount),
      new Uint8Array(frameCount),
    ];
    const mm30PhonesL = new Float32Array(frameCount);
    const mm30PhonesR = new Float32Array(frameCount);
    const mt44PhonesL = new Float32Array(frameCount);
    const mt44PhonesR = new Float32Array(frameCount);
    const mt44LineOut: [Float32Array, Float32Array, Float32Array, Float32Array] = [
      new Float32Array(frameCount),
      new Float32Array(frameCount),
      new Float32Array(frameCount),
      new Float32Array(frameCount),
    ];

    const micScratch: [number, number, number, number] = [0, 0, 0, 0];
    const hooks = input.creativeHooks;
    const mm30PhonesLevel = this.mm30.getPhonesLevel();

    for (let n = 0; n < frameCount; n++) {
      hooks?.beginSampleFrame?.();

      for (let c = 0; c < 4; c++) {
        const buf = input.micLineIn[c];
        micScratch[c] = buf && n < buf.length ? buf[n] : 0;
      }
      const auxL = input.auxInL && n < input.auxInL.length ? input.auxInL[n] : 0;
      const auxR = input.auxInR && n < input.auxInR.length ? input.auxInR[n] : 0;

      // 1. Ruta Replay del PB44 alimenta MM30 TAPE IN 1–4 desde las salidas MT44 del paso previo
      const preRoute = this.pb44.routeSample(
        {
          mm30TapeOut: [0, 0, 0, 0],
          mm30LineOutL: 0,
          mm30LineOutR: 0,
          mt44LineOut: this.prevMt44LineOut,
        },
        input.accessory
      );

      // 2. Procesar mezclador MM30 (MIC/LINE + TAPE IN desde PB44 + AUX IN + BBD + EQ 7 bandas + hooks C.A.S.E.)
      const mmOut = this.mm30.processSample(
        {
          micLineIn: micScratch,
          tapeIn: preRoute.mm30TapeIn,
          auxInL: auxL,
          auxInR: auxR,
        },
        hooks
      );

      for (let c = 0; c < 4; c++) {
        channelInputTap[c][n] = mmOut.channelInputTap[c];
        channelInputOverload[c][n] = mmOut.channelInputOverload[c] ? 1 : 0;
      }

      // 3. Ruta Recording del PB44 (selectores TAPE OUT / L / R + cables + Recording Accessory) -> MT44 LINE IN 1–4
      const recRoute = this.pb44.routeSample(
        {
          mm30TapeOut: mmOut.tapeOut,
          mm30LineOutL: mmOut.lineOutL,
          mm30LineOutR: mmOut.lineOutR,
          mt44LineOut: this.prevMt44LineOut,
        },
        input.accessory
      );

      this.singleSampleInputs[0][0] = recRoute.mt44LineIn[0];
      this.singleSampleInputs[1][0] = recRoute.mt44LineIn[1];
      this.singleSampleInputs[2][0] = recRoute.mt44LineIn[2];
      this.singleSampleInputs[3][0] = recRoute.mt44LineIn[3];

      // 4. Procesar grabador de 4 pistas MT44
      const mtOut = this.mt44.processBlock(this.singleSampleInputs, 1);

      for (let t = 0; t < 4; t++) {
        const s = mtOut.lineOut[t][0];
        this.prevMt44LineOut[t] = s;
        mt44LineOut[t][n] = s;
      }

      let finalStereoL = mmOut.stereoOutL;
      let finalStereoR = mmOut.stereoOutR;
      let finalPreMasterL = mmOut.preMasterL;
      let finalPreMasterR = mmOut.preMasterR;
      if (hooks?.processUniversalReturnsAndMaster) {
        hooks.processUniversalReturnsAndMaster(
          finalStereoL,
          finalStereoR,
          this.masterHookScratch,
          mmOut.preMasterL,
          mmOut.preMasterR,
          this.preMasterHookScratch
        );
        finalStereoL = this.masterHookScratch.left;
        finalStereoR = this.masterHookScratch.right;
        finalPreMasterL = this.preMasterHookScratch.left;
        finalPreMasterR = this.preMasterHookScratch.right;
      }

      stereoOutL[n] = finalStereoL;
      stereoOutR[n] = finalStereoR;
      preMasterOutL[n] = finalPreMasterL;
      preMasterOutR[n] = finalPreMasterR;
      lineOutL[n] = mmOut.lineOutL;
      lineOutR[n] = mmOut.lineOutR;
      mm30PhonesL[n] = hooks?.processUniversalReturnsAndMaster
        ? finalStereoL * mm30PhonesLevel
        : mmOut.phonesL;
      mm30PhonesR[n] = hooks?.processUniversalReturnsAndMaster
        ? finalStereoR * mm30PhonesLevel
        : mmOut.phonesR;
      mt44PhonesL[n] = mtOut.phonesL[0];
      mt44PhonesR[n] = mtOut.phonesR[0];
    }

    return {
      stereoOutL,
      stereoOutR,
      preMasterOutL,
      preMasterOutR,
      lineOutL,
      lineOutR,
      channelInputTap,
      channelInputOverload,
      mt44LineOut,
      mm30PhonesL,
      mm30PhonesR,
      mt44PhonesL,
      mt44PhonesR,
      mt44Snapshot: this.mt44.getSnapshot(),
    };
  }

  public exportSessionExtension(): YamahaMt44SystemSessionExtension {
    return {
      schemaVersion: 1,
      mt44: this.mt44.exportSessionState(),
      mm30: this.mm30.exportSessionState() as unknown as Record<string, unknown>,
      pb44: this.pb44.exportSessionState() as unknown as Record<string, unknown>,
    };
  }

  public restoreSessionExtension(ext: YamahaMt44SystemSessionExtension): void {
    this.mt44.restoreSessionState(ext.mt44 as Mt44RecorderSessionState);
    this.mm30.restoreSessionState(
      (ext.mm30 as unknown as Mm30SessionState | undefined) ?? createDefaultMm30SessionState()
    );
    this.pb44.restoreSessionState(
      (ext.pb44 as unknown as Pb44SessionState | undefined) ?? createDefaultPb44SessionState()
    );
  }

  public applyLiveSessionExtension(ext: YamahaMt44SystemSessionExtension): void {
    this.mt44.applyLiveSessionState(ext.mt44 as Mt44RecorderSessionState);
    this.mm30.restoreSessionState(
      (ext.mm30 as unknown as Mm30SessionState | undefined) ?? createDefaultMm30SessionState()
    );
    this.pb44.restoreSessionState(
      (ext.pb44 as unknown as Pb44SessionState | undefined) ?? createDefaultPb44SessionState()
    );
  }
}
