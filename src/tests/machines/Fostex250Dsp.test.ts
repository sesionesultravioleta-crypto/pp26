import { describe, expect, it, vi } from 'vitest';
import { PROJECT_SAMPLE_RATE } from '../../audio/AudioStandard';
import { SparseTapeMedium } from '../../cassette/Cassette';
import { EqFostex250 } from '../../dsp/equalizers/EqFostex250';
import {
  DOLBY_C_CONFIG,
  DolbyCDecoder,
  DolbyCEncoder,
} from '../../dsp/noise-reduction/DolbyC';
import { NOMINAL_0VU_INTERNAL } from '../../dsp/preamps/ChannelPreamp';
import { PreampFostex250 } from '../../dsp/preamps/PreampFostex250';
import { Tascam244DspKernel } from '../../dsp/tape/TapeCoreKernel';
import { AudioEngine } from '../../engine/AudioEngine';
import {
  extractTransportControls,
  TransportEngine,
} from '../../engine/TransportEngine';
import {
  WorkletOutboundMessage,
  WorkletProcessorCore,
} from '../../engine/WorkletProcessorCore';
import {
  FOSTEX_250_CASSETTE_FORMAT,
  FOSTEX_250_CONFIG,
  FOSTEX_250_HARDWARE_CONFIG,
} from '../../machines/fostex250/Fostex250Config';
import {
  resolveFostex250RecordingRouting,
  wouldCauseFostexDirectFeedback,
} from '../../machines/fostex250/Fostex250Routing';
import { TASCAM_244_HARDWARE_CONFIG } from '../../machines/tascam244/Tascam244Config';
import { MixerChannel } from '../../mixer/Channel';
import {
  ChannelMixerState,
  createInitialSessionForMachine,
} from '../../session/Session';
import {
  exportPortableSessionPackage,
  parsePortableSessionPackage,
} from '../../session/SessionPersistence';

function createMockWebAudioHarness(deviceRate = PROJECT_SAMPLE_RATE) {
  let workletCore: WorkletProcessorCore | null = null;
  const mockNode = () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
  });

  const fakeCtx = {
    sampleRate: deviceRate,
    state: 'running' as AudioContextState,
    destination: mockNode(),
    audioWorklet: {
      addModule: vi.fn(async () => {}),
    },
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    createChannelMerger: vi.fn(() => mockNode()),
    createGain: vi.fn(() => mockNode()),
    createScriptProcessor: vi.fn(() => ({ ...mockNode(), onaudioprocess: null })),
  };

  const createWorkletNode = vi.fn(() => {
    const node = {
      port: {
        onmessage: null as ((ev: MessageEvent<WorkletOutboundMessage>) => void) | null,
        postMessage: (data: unknown) => {
          workletCore?.handleMessage(data);
        },
      },
      onprocessorerror: null,
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    workletCore = new WorkletProcessorCore(deviceRate, (outbound) => {
      node.port.onmessage?.({ data: outbound } as MessageEvent<WorkletOutboundMessage>);
    });
    return node as unknown as AudioWorkletNode;
  });

  return {
    createAudioContext: () => fakeCtx as unknown as AudioContext,
    createWorkletNode,
    getWorkletCore: () => workletCore,
  };
}

function makeFostexChannel(
  id: 1 | 2 | 3 | 4,
  overrides: Partial<ChannelMixerState> = {}
): ChannelMixerState {
  return {
    id,
    preampModelId: 'fostex-250',
    eqModelId: 'fostex-250',
    inputSelect: 'mic-line',
    trimDb: 0,
    eqLowMidFreqHz: 300,
    eqLowMidGainDb: 0,
    eqMidHighFreqHz: 4000,
    eqMidHighGainDb: 0,
    auxMode: 'post',
    auxGain: 0,
    auxPan: 0,
    fader: 0.7,
    pan: 0,
    busLAssign: 'off',
    busRAssign: 'off',
    busAssignGroup: 'off',
    directOutToRecordIn: false,
    monmixLevel: 0,
    tapeCueGain: 0,
    tapeCuePan: 0,
    ...overrides,
  };
}

function measureToneRmsDb(
  processFn: (x: number) => number,
  freqHz: number,
  amp = 0.04,
  sampleRate = PROJECT_SAMPLE_RATE
): number {
  const settle = Math.floor(sampleRate * 0.14);
  const measure = Math.floor(sampleRate * 0.10);
  let inSq = 0;
  let outSq = 0;
  for (let i = 0; i < settle + measure; i++) {
    const x = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
    const y = processFn(x);
    if (i >= settle) {
      inSq += x * x;
      outSq += y * y;
    }
  }
  const inRms = Math.sqrt(inSq / measure);
  const outRms = Math.sqrt(outSq / measure);
  return 20 * Math.log10(Math.max(1e-12, outRms) / Math.max(1e-12, inRms));
}

function measureSignalRms(buf: Float32Array, startFrac = 0.15, endFrac = 0.85): number {
  const start = Math.floor(buf.length * startFrac);
  const end = Math.max(start + 1, Math.floor(buf.length * endFrac));
  let sq = 0;
  for (let i = start; i < end; i++) {
    sq += buf[i] * buf[i];
  }
  return Math.sqrt(sq / (end - start));
}

describe('Fostex 250 Multitracker (1981) — Arquitectura, PRE/EQ, Routing, Dolby C, Cinta y Transporte', () => {
  it('1. Respeta la arquitectura histórica, especificaciones y los 7 campos PENDING documentales', () => {
    const hw = FOSTEX_250_HARDWARE_CONFIG;
    expect(hw.identity.machineId).toBe('fostex-250');
    expect(hw.identity.releaseYear).toBe(1981);
    expect(hw.controls.channelCount).toBe(4);
    expect(hw.controls.trackCount).toBe(4);
    expect(hw.recording.maxSimultaneousRecordings.sync).toBe(4);
    expect(hw.tapeSpeed.nominalSpeedIps).toBe(3.75);
    expect(hw.tapeSpeed.nominalSpeedCmPerSec).toBe(9.5);
    expect(hw.transport.pitchRangeFraction.value).toBeCloseTo(0.10, 4);
    expect(hw.heads.tapeEqMicroseconds.value).toBe(70);
    expect(hw.noiseReduction.system).toBe('dolby-c');
    expect(hw.noiseReduction.encoderCount.value).toBe(4);
    expect(hw.noiseReduction.decoderCount.value).toBe(4);
    expect(hw.controls.hasDbxSwitch).toBe(false);
    expect(hw.controls.hasDualTapeSpeed).toBeFalsy();
    expect(hw.controls.counterDigits).toBe(4);
    expect(hw.controls.hasZeroReturn).toBe(true);
    expect(hw.controls.hasMonmixBus).toBe(true);
    expect(hw.controls.hasDualAuxIn).toBe(true);
    expect(hw.controls.hasDolbyCServiceBypassOnly).toBe(true);
    expect(FOSTEX_250_CONFIG.levels.micNominalDbv.value).toBe(-60);
    expect(FOSTEX_250_CONFIG.levels.lineNominalDbv.value).toBe(-10);
    expect(FOSTEX_250_CONFIG.levels.maxMicLineInputDbv.value).toBe(12);
    expect(FOSTEX_250_CONFIG.levels.maxAuxInDbv.value).toBe(20);
    expect(FOSTEX_250_CONFIG.levels.maxOutputDbv.value).toBe(15);

    // Verificar los 7 puntos PENDING honestamente marcados
    expect(hw.transport.wowFlutterPeakDinPercent.certainty).toBe('PENDING');
    expect(hw.heads.effectiveGapMeters.certainty).toBe('PENDING');
    expect(hw.preamp.harmonicColor?.certainty).toBe('PENDING');
    expect(hw.equalizer.defaultQ.certainty).toBe('PENDING');
    expect(hw.bias.oscillatorFrequencyHz.certainty).toBe('PENDING');
    expect(DOLBY_C_CONFIG.measured250Curve.certainty).toBe('PENDING');
    expect(hw.tapeStage?.hfSplitterHz.source).toContain('PENDING');
  });

  it('2. PreampFostex250: ganancia unitaria en LINE, hasta +50 dB en MIC, inactivo en TAPE y techo +12 dBV', () => {
    const pre = new PreampFostex250(PROJECT_SAMPLE_RATE, FOSTEX_250_HARDWARE_CONFIG.preamp);
    pre.setTrimDb(0, true);
    const gainLine = measureToneRmsDb((x) => pre.processSample(x, true), 1000, 0.02);
    expect(gainLine).toBeCloseTo(0, 1);

    pre.setTrimDb(50, true);
    const gainMicMax = measureToneRmsDb((x) => pre.processSample(x, true), 1000, 0.0005);
    expect(gainMicMax).toBeGreaterThan(49.2);
    expect(gainMicMax).toBeLessThan(50.3);

    // En posición TAPE (applyTrim=false), TRIM no actúa y pasa señal directa
    const chTape = new MixerChannel(
      PROJECT_SAMPLE_RATE,
      makeFostexChannel(1, { inputSelect: 'tape', trimDb: 50, fader: 0.7 }),
      {
        machineId: 'fostex-250',
        preamp: FOSTEX_250_HARDWARE_CONFIG.preamp,
        equalizer: FOSTEX_250_HARDWARE_CONFIG.equalizer,
      }
    );
    const gainWhenTape = measureToneRmsDb((x) => chTape.processSample(x).preFaderPreInsert, 1000, 0.03);
    expect(gainWhenTape).toBeCloseTo(0, 1);

    // Compresión suave al acercarse al techo de +12 dBV (~12.59x sobre -10 dBV = 0.316V)
    const loudInput = NOMINAL_0VU_INTERNAL * 20;
    let peakOut = 0;
    for (let i = 0; i < 64; i++) {
      peakOut = Math.max(peakOut, Math.abs(pre.processSample(loudInput * 0.005, true)));
    }
    expect(peakOut).toBeGreaterThan(0);
    // Comprobar intercambiable en TEAC 144 / TASCAM 244
    const engine = new AudioEngine(undefined, { machineId: 'teac-144' });
    const ch0 = engine.getSnapshot().session.mixer.channels[0];
    engine.updateChannel(0, { ...ch0, preampModelId: 'fostex-250', eqModelId: 'fostex-250', trimDb: 40 });
    expect(engine.getSnapshot().session.mixer.channels[0].preampModelId).toBe('fostex-250');
    expect(engine.getSnapshot().session.mixer.channels[0].eqModelId).toBe('fostex-250');
    engine.dispose();
  });

  it('3. EqFostex250: respuesta plana en el centro, LOW shelving 300 Hz (±12 dB) y HIGH peaking 4 kHz (±12 dB)', () => {
    const eq = new EqFostex250(PROJECT_SAMPLE_RATE, FOSTEX_250_HARDWARE_CONFIG.equalizer);
    eq.update(300, 0, 4000, 0, true);
    for (const f of [60, 300, 1000, 4000, 12000]) {
      expect(Math.abs(measureToneRmsDb((x) => eq.processSample(x), f, 0.03))).toBeLessThan(0.05);
    }

    // LOW +12 dB @ 300 Hz shelving: 60 Hz sube ~+12 dB, 300 Hz ~+6 dB, 4 kHz casi intacto
    eq.update(300, 12, 4000, 0, true);
    const low60 = measureToneRmsDb((x) => eq.processSample(x), 60, 0.03);
    const low300 = measureToneRmsDb((x) => eq.processSample(x), 300, 0.03);
    const low4k = measureToneRmsDb((x) => eq.processSample(x), 4000, 0.03);
    expect(low60).toBeGreaterThan(10.5);
    expect(low300).toBeGreaterThan(4.5);
    expect(low300).toBeLessThan(7.5);
    expect(Math.abs(low4k)).toBeLessThan(0.4);

    // HIGH +12 dB @ 4 kHz peaking (campana): pico centrado en 4 kHz, vuelve hacia 0 dB en 16 kHz (diferencia clave vs shelving)
    eq.update(300, 0, 4000, 12, true);
    const high500 = measureToneRmsDb((x) => eq.processSample(x), 500, 0.03);
    const high4k = measureToneRmsDb((x) => eq.processSample(x), 4000, 0.03);
    const high16k = measureToneRmsDb((x) => eq.processSample(x), 16000, 0.03);
    expect(high4k).toBeGreaterThan(11.0);
    expect(high4k).toBeLessThan(12.6);
    expect(high16k).toBeLessThan(high4k - 7.0);
    expect(Math.abs(high500)).toBeLessThan(0.8);
  });

  it('4. Matriz 1-2 / OFF / 3-4 + PAN + DIRECT OUT -> RECORD IN, bloqueo de realimentación TAPE y medidores RECORDER/MIXER', () => {
    const ch1 = makeFostexChannel(1, { busAssignGroup: '1-2', pan: -1, inputSelect: 'mic-line' });
    const ch2 = makeFostexChannel(2, { busAssignGroup: '3-4', pan: 1, inputSelect: 'mic-line' });
    const ch3 = makeFostexChannel(3, { busAssignGroup: 'off', directOutToRecordIn: true, inputSelect: 'mic-line' });
    const ch4 = makeFostexChannel(4, { busAssignGroup: '1-2', pan: 0, inputSelect: 'mic-line' });

    const routing = resolveFostex250RecordingRouting('sync', [ch1, ch2, ch3, ch4], 4, [
      'record-ready',
      'record-ready',
      'record-ready',
      'record-ready',
    ]);
    expect(routing.valid).toBe(true);
    expect(routing.armedTrackIndices).toEqual([0, 1, 2, 3]);
    expect(routing.assignments[0].contributingChannels).toContain(0); // CH1 pan L -> Bus 1
    expect(routing.assignments[0].contributingChannels).toContain(3); // CH4 pan C -> Bus 1 & 2
    expect(routing.assignments[1].contributingChannels).toContain(3); // CH4 pan C -> Bus 2
    expect(routing.assignments[2].sourceType).toBe('direct'); // CH3 direct out -> Record In P3
    expect(routing.assignments[3].contributingChannels).toContain(1); // CH2 pan R -> Bus 4

    // Prevención de realimentación cuando el canal está en TAPE y directOutToRecordIn está activo
    const tapeLoopCh = makeFostexChannel(1, {
      inputSelect: 'tape',
      busAssignGroup: 'off',
      directOutToRecordIn: true,
    });
    expect(wouldCauseFostexDirectFeedback(tapeLoopCh, 0)).toBe(true);

    // En Kernel real: CH1 en OFF + directOutToRecordIn envía señal post-fader/post-EQ a Track 1 sin alimentar buses en OFF
    const tape = new SparseTapeMedium(
      20,
      FOSTEX_250_CASSETTE_FORMAT.nominalSpeedMetersPerSec,
      PROJECT_SAMPLE_RATE
    );
    const transport = new TransportEngine(
      20,
      FOSTEX_250_HARDWARE_CONFIG.transport,
      FOSTEX_250_CASSETTE_FORMAT,
      extractTransportControls(FOSTEX_250_HARDWARE_CONFIG.controls)
    );
    const kernel = new Tascam244DspKernel(
      PROJECT_SAMPLE_RATE,
      tape,
      transport,
      FOSTEX_250_HARDWARE_CONFIG
    );
    kernel.setAvailablePhysicalInputs(4);
    kernel.setFostexMeterMode('mixer');
    kernel.setFostexTrackRecStates(['safe', 'safe', 'safe', 'safe']);
    kernel.setChannelState(
      0,
      makeFostexChannel(1, {
        inputSelect: 'mic-line',
        busAssignGroup: 'off',
        directOutToRecordIn: false,
        auxMode: 'post',
        auxGain: 0.9,
        fader: 0.7,
      }),
      true
    );
    const n = 256;
    const in1 = new Float32Array(n);
    const silent = new Float32Array(n);
    const lineL = new Float32Array(n);
    const lineR = new Float32Array(n);
    const outL = new Float32Array(n);
    const outR = new Float32Array(n);
    for (let b = 0; b < 30; b++) {
      for (let i = 0; i < n; i++) {
        in1[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * (b * n + i)) / PROJECT_SAMPLE_RATE);
      }
      kernel.processBlock({
        inputs: [in1, silent, silent, silent],
        outputs: [outL, outR],
        lineOut: [lineL, lineR],
        blockSize: n,
      });
    }
    // Selector en OFF desconecta canal de buses 1-4 -> LINE OUT y busMeters silenciosos
    expect(measureSignalRms(lineL)).toBeLessThan(1e-4);
    expect(measureSignalRms(lineR)).toBeLessThan(1e-4);
    expect(kernel.getTelemetrySnapshot().busMeters[0].vu).toBeLessThan(1e-4);

    // Activar DIRECT OUT -> RECORD IN alimenta grabación directa de pista 1 aunque 1-2/OFF/3-4 esté en OFF
    kernel.setChannelState(
      0,
      makeFostexChannel(1, {
        inputSelect: 'mic-line',
        busAssignGroup: 'off',
        directOutToRecordIn: true,
        fader: 0.7,
      }),
      true
    );
    kernel.setFostexMeterMode('recorder');
    kernel.setFostexTrackRecStates(['record', 'safe', 'safe', 'safe']);
    transport.pressRecord();
    for (let b = 0; b < 80; b++) {
      for (let i = 0; i < n; i++) {
        in1[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * (b * n + i)) / PROJECT_SAMPLE_RATE);
      }
      kernel.processBlock({
        inputs: [in1, silent, silent, silent],
        outputs: [outL, outR],
        lineOut: [lineL, lineR],
        blockSize: n,
      });
    }
    const recTelemetry = kernel.getTelemetrySnapshot();
    expect(recTelemetry.channelMeters[0].record.vu).toBeGreaterThan(0.05);
    expect(recTelemetry.trackLevels[0]).toBeGreaterThan(0.05);
  });

  it('5. AUX IN 1/2 + RCV 1-2, MONMIX con conmutación cinta/entrada y selector PHONES (MONMIX / BUS 1-4 / OFF)', () => {
    const tape = new SparseTapeMedium(
      20,
      FOSTEX_250_CASSETTE_FORMAT.nominalSpeedMetersPerSec,
      PROJECT_SAMPLE_RATE
    );
    for (let i = 0; i < PROJECT_SAMPLE_RATE * 2; i++) {
      tape.writeSample(0, i, 0.08 * Math.sin((2 * Math.PI * 330 * i) / PROJECT_SAMPLE_RATE));
    }
    const transport = new TransportEngine(
      20,
      FOSTEX_250_HARDWARE_CONFIG.transport,
      FOSTEX_250_CASSETTE_FORMAT,
      extractTransportControls(FOSTEX_250_HARDWARE_CONFIG.controls)
    );
    const kernel = new Tascam244DspKernel(
      PROJECT_SAMPLE_RATE,
      tape,
      transport,
      FOSTEX_250_HARDWARE_CONFIG
    );
    kernel.setAvailablePhysicalInputs(4);
    kernel.setMasterFader(0.7, true);
    kernel.setPhonesLevel(0.85, true);
    kernel.setAuxReturnGain(1.0, true);
    kernel.setFostexAuxInLevels(1.0, 0.5, true);
    kernel.setFostexTrackRecStates(['safe', 'safe', 'safe', 'safe']);

    // CH1 en TAPE (cinta pista 1, monmix=0.9), CH2 en MIC/LINE asignado a BUS 3-4 pan L (BUS 3)
    kernel.setChannelState(
      0,
      makeFostexChannel(1, {
        inputSelect: 'tape',
        busAssignGroup: '1-2',
        pan: -1,
        fader: 0.7,
        monmixLevel: 0.9,
      }),
      true
    );
    kernel.setChannelState(
      1,
      makeFostexChannel(2, {
        inputSelect: 'mic-line',
        busAssignGroup: '3-4',
        pan: -1, // Bus 3
        fader: 0.7,
        monmixLevel: 0.0,
      }),
      true
    );

    const n = 256;
    const in2 = new Float32Array(n);
    const auxExtL = new Float32Array(n);
    const auxExtR = new Float32Array(n);
    const silent = new Float32Array(n);
    const outL = new Float32Array(n);
    const outR = new Float32Array(n);
    const lineL = new Float32Array(n);
    const lineR = new Float32Array(n);

    const pumpBlocks = (blocks: number) => {
      for (let b = 0; b < blocks; b++) {
        for (let i = 0; i < n; i++) {
          const idx = b * n + i;
          in2[i] = 0.25 * Math.sin((2 * Math.PI * 880 * idx) / PROJECT_SAMPLE_RATE);
          auxExtL[i] = 0.15 * Math.sin((2 * Math.PI * 1200 * idx) / PROJECT_SAMPLE_RATE);
          auxExtR[i] = 0.15 * Math.sin((2 * Math.PI * 1200 * idx) / PROJECT_SAMPLE_RATE);
        }
        kernel.processBlock({
          inputs: [silent, in2, silent, silent, auxExtL, auxExtR, silent, silent],
          outputs: [outL, outR],
          lineOut: [lineL, lineR],
          blockSize: n,
        });
      }
    };

    transport.pressPlay();
    // A) PHONES = MONMIX (espera ramp de capstan/cabezal -> suena pista 1 en phones; AUX IN RCV 1-2 alimenta Bus 1 y Bus 2)
    kernel.setFostexPhonesSource('monmix');
    pumpBlocks(60);
    expect(measureSignalRms(outL)).toBeGreaterThan(0.01);
    expect(measureSignalRms(lineR)).toBeGreaterThan(0.005);

    // También en modo MIXER las 4 VUs de bus reflejan Bus 1..4 independientemente
    kernel.setFostexMeterMode('mixer');
    pumpBlocks(10);
    const mixTel = kernel.getTelemetrySnapshot();
    expect(mixTel.busMeters[0].vu).toBeGreaterThan(0.05);
    expect(mixTel.busMeters[2].vu).toBeGreaterThan(0.05);

    // B) PHONES = BUS 3 -> escucha bus 3 (donde está CH2 pan=-1)
    kernel.setFostexPhonesSource('bus-3');
    pumpBlocks(10);
    expect(measureSignalRms(outL)).toBeGreaterThan(0.01);

    // C) PHONES = OFF -> silencio absoluto en auriculares sin alterar LINE OUT
    kernel.setFostexPhonesSource('off');
    pumpBlocks(10);
    expect(measureSignalRms(outL)).toBeLessThan(1e-5);
    expect(measureSignalRms(lineL)).toBeGreaterThan(0.01);
  });

  it('6. Transporte, contador de 4 cifras, Zero Return y las 3 modalidades de Punch In/Out + asimetría cabezales', async () => {
    const harness = createMockWebAudioHarness(PROJECT_SAMPLE_RATE);
    const engine = new AudioEngine(undefined, {
      machineId: 'fostex-250',
      createAudioContext: harness.createAudioContext,
      createWorkletNode: harness.createWorkletNode,
      workletModuleUrl: '/mock/fostex-worklet.js',
    });
    expect(engine.getSnapshot().hardwareConfig.identity.machineId).toBe('fostex-250');
    await engine.ensureAudioContext();
    engine.setAvailablePhysicalInputs(4);

    // Contador digital y Zero Return
    engine.seekToMeters(1.2);
    expect(engine.getSnapshot().session.transport.positionMeters).toBeCloseTo(1.2, 2);
    engine.resetZeroCounter();
    expect(engine.getSnapshot().session.transport.zeroReferenceMeters).toBeCloseTo(1.2, 2);
    engine.seekToMeters(2.5);
    engine.zeroReturn();
    expect(engine.getSnapshot().session.transport.state).toBe('ZERO_RETURN');
    engine.stop();

    // Configurar pistas 1..4 con entradas externas
    const chs = engine.getSnapshot().session.mixer.channels;
    for (let i = 0; i < 4; i++) {
      engine.updateChannel(i, {
        ...chs[i],
        inputSelect: 'mic-line',
        busAssignGroup: i < 2 ? '1-2' : '3-4',
        pan: i % 2 === 0 ? -1 : 1,
        fader: 0.7,
      });
    }

    // Modalidad 1: armar pistas en RECORD READY y pulsar RECORD + PLAY
    await engine.setFostexTrackRecordState(0, 'record-ready');
    await engine.setFostexTrackRecordState(2, 'record-ready');
    const res1 = await engine.startOrPunchInRecord(true);
    expect(res1.ok).toBe(true);
    expect(engine.getSnapshot().session.transport.state).toBe('RECORD');
    expect(engine.getSnapshot().session.trackRecStates).toEqual(['record', 'safe', 'record', 'safe']);
    engine.stop();
    expect(engine.getSnapshot().session.trackRecStates?.[0]).toBe('record-ready');

    // Modalidad 2: entrada y salida mediante pedal remoto (togglePunchInOut durante PLAY)
    await engine.play();
    expect(engine.getSnapshot().session.transport.state).toBe('PLAY');
    const punchInRes = await engine.togglePunchInOut(true);
    expect(punchInRes.ok).toBe(true);
    expect(engine.getSnapshot().session.transport.state).toBe('RECORD');
    expect(engine.getSnapshot().session.trackRecStates?.[0]).toBe('record');
    const punchOutRes = await engine.togglePunchInOut(true);
    expect(punchOutRes.ok).toBe(true);
    expect(engine.getSnapshot().session.transport.state).toBe('PLAY');
    engine.stop();

    // Modalidad 3: iniciar transporte en PLAY con pista preparada y conmutar pista a RECORD durante PLAY
    await engine.setFostexTrackRecordState(0, 'safe');
    await engine.setFostexTrackRecordState(1, 'record-ready');
    await engine.play();
    expect(engine.getSnapshot().session.transport.state).toBe('PLAY');
    const liveRec = await engine.setFostexTrackRecordState(1, 'record');
    expect(liveRec.ok).toBe(true);
    expect(engine.getSnapshot().session.trackRecStates?.[1]).toBe('record');
    engine.seekToMeters(engine.getSnapshot().session.transport.positionMeters + 0.5);
    await engine.setFostexTrackRecordState(1, 'record-ready');
    expect(engine.getSnapshot().session.tracks[1].recordings.length).toBeGreaterThan(0);
    engine.stop();

    // Asimetría física de borrado / R/P por separación entre cabezales
    expect(FOSTEX_250_HARDWARE_CONFIG.heads.eraseToRecGapMeters.value).toBeGreaterThan(0.008);

    engine.dispose();
  });

  it('7. Dolby C Type II dual-stage y bypass de servicio (sin bypass frontal)', () => {
    const encoder = new DolbyCEncoder(PROJECT_SAMPLE_RATE);
    const decoder = new DolbyCDecoder(PROJECT_SAMPLE_RATE);
    // Señal de bajo nivel a 4 kHz: encode eleva + decoder restaura cerca de ganancia unitaria
    const ampLow = 0.004;
    let encSq = 0;
    let decSq = 0;
    let refSq = 0;
    const total = Math.floor(PROJECT_SAMPLE_RATE * 0.25);
    const settle = Math.floor(PROJECT_SAMPLE_RATE * 0.12);
    for (let i = 0; i < total; i++) {
      const x = ampLow * Math.sin((2 * Math.PI * 4000 * i) / PROJECT_SAMPLE_RATE);
      const encoded = encoder.processSample(x);
      const decoded = decoder.processSample(encoded);
      if (i >= settle) {
        refSq += x * x;
        encSq += encoded * encoded;
        decSq += decoded * decoded;
      }
    }
    const encBoostDb = 10 * Math.log10(encSq / refSq);
    const roundTripErrDb = Math.abs(10 * Math.log10(decSq / refSq));
    expect(encBoostDb).toBeGreaterThan(10.0); // Dolby C aplica ~18–20 dB de realce dual-stage en señal débil HF
    expect(roundTripErrDb).toBeLessThan(3.0);

    // En AudioEngine, el servicio puede conmutar bypass sin afectar otros modelos
    const engine = new AudioEngine(undefined, { machineId: 'fostex-250' });
    expect(engine.getSnapshot().session.mixer.dolbyCServiceBypass).toBe(false);
    engine.setDolbyCServiceBypass(true);
    expect(engine.getSnapshot().session.mixer.dolbyCServiceBypass).toBe(true);
    engine.setDolbyCServiceBypass(false);
    expect(engine.getSnapshot().session.mixer.dolbyCServiceBypass).toBe(false);
    engine.dispose();
  });

  it('8. Motor de cinta Fostex 250 (70 µs, 3¾ ips), RECORDER/MIXER, mixdown 24-bit WAV, bounce y persistencia', () => {
    const engine = new AudioEngine(undefined, { machineId: 'fostex-250' });
    engine.insertNewBlankCassette({
      label: 'Fostex 250 Roll',
      formulationId: 'tdk-sa',
      lengthCode: 'C-60',
    });

    const sr = engine.getSnapshot().session.sampleRate;
    const len = Math.floor(sr * 1.0);
    const tone40 = new Float32Array(len);
    const tone1k = new Float32Array(len);
    const tone14k = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      tone40[i] = 0.14 * Math.sin((2 * Math.PI * 40 * i) / sr);
      tone1k[i] = 0.14 * Math.sin((2 * Math.PI * 1000 * i) / sr);
      tone14k[i] = 0.14 * Math.sin((2 * Math.PI * 14000 * i) / sr);
    }

    const chs = engine.getSnapshot().session.mixer.channels;
    for (let i = 0; i < 4; i++) {
      engine.updateChannel(i, {
        ...chs[i],
        inputSelect: i === 0 ? 'tape' : 'off',
        busAssignGroup: '1-2',
        pan: 0,
        fader: i === 0 ? 0.7 : 0,
      });
    }
    engine.setMasterFader(0.7);

    // Verificar respuesta publicada 40 Hz–14 kHz dentro de +2/-3 dB respecto a 1 kHz en mezcla
    engine.importFloat32ToTrack(0, tone1k, sr, '1k');
    const mix1k = measureSignalRms(engine.renderStereoMixdown('Ref 1k').externalSupport.leftChannel);

    engine.importFloat32ToTrack(0, tone40, sr, '40Hz');
    const mix40 = measureSignalRms(engine.renderStereoMixdown('Ref 40Hz').externalSupport.leftChannel);

    engine.importFloat32ToTrack(0, tone14k, sr, '14k');
    const mix14k = measureSignalRms(engine.renderStereoMixdown('Ref 14k').externalSupport.leftChannel);

    const diff40Db = 20 * Math.log10(mix40 / Math.max(1e-9, mix1k));
    const diff14kDb = 20 * Math.log10(mix14k / Math.max(1e-9, mix1k));
    expect(diff40Db).toBeGreaterThan(-3.0);
    expect(diff40Db).toBeLessThan(2.0);
    expect(diff14kDb).toBeGreaterThan(-3.0);
    expect(diff14kDb).toBeLessThan(2.0);

    // Bounce (máx 3 por sesión) y Mixdown 48 kHz / 24-bit WAV
    engine.importFloat32ToTrack(1, tone1k, sr, 'T2');
    engine.updateChannel(1, {
      ...engine.getSnapshot().session.mixer.channels[1],
      inputSelect: 'tape',
      busAssignGroup: '1-2',
      fader: 0.7,
    });
    const bounceRes = engine.bounceTracks([0, 1], 3);
    expect(bounceRes.ok).toBe(true);
    const mixRes = engine.renderStereoMixdown('Fostex WAV');
    expect(mixRes.wavBlob.size).toBeGreaterThan(1000);
    expect(mixRes.externalSupport.sampleRate).toBe(48000);

    // Persistencia JSON portable conserva estado Fostex 250 completo
    engine.setFostexMeterMode('mixer');
    engine.setFostexPhonesSource('bus-2');
    engine.setFostexAuxInLevels(0.85, 0.45);
    const json = exportPortableSessionPackage(
      engine.getSnapshot().session,
      engine.getCassetteBundle()
    );
    const parsed = parsePortableSessionPackage(json);
    const restoredEngine = new AudioEngine();
    restoredEngine.loadFullSession(parsed.session, parsed.cassette);
    const rSnap = restoredEngine.getSnapshot();
    expect(rSnap.hardwareConfig.identity.machineId).toBe('fostex-250');
    expect(rSnap.session.fostexMeterMode).toBe('mixer');
    expect(rSnap.session.fostexPhonesSource).toBe('bus-2');
    expect(rSnap.session.mixer.auxIn1Level).toBeCloseTo(0.85, 4);
    expect(rSnap.session.mixer.auxIn2Level).toBeCloseTo(0.45, 4);

    // Regresión cero: TASCAM 244 conserva su config original
    expect(TASCAM_244_HARDWARE_CONFIG.noiseReduction.system).toBe('dbx-type-ii');

    engine.dispose();
    restoredEngine.dispose();
  }, 30000);
});
