import React, { useMemo, useState } from 'react';
import {
  getMonoInsertCatalog,
  getProcessorDescriptor,
  getStereoMasterCatalog,
  UniversalProcessorDescriptor,
  UniversalProcessorType,
} from '../../dsp/effects/UniversalProcessorCatalog';
import {
  listEqualizerHardwareModules,
  listPreampHardwareModules,
  resolveEqualizerModuleConfig,
  resolvePreampModuleConfig,
} from '../../machines/HardwareModuleCatalog';
import type { MachineId } from '../../machines/Machine';
import {
  createDefaultMm30SessionState,
  Mm30ChannelInputSource,
  Mm30ChannelState,
  Mm30SessionState,
} from '../../machines/yamahaMt44/Mm30MixerUnit';
import { YAMAHA_MM30_CONFIG } from '../../machines/yamahaMt44/YamahaMm30Config';
import {
  createDefaultPb44SessionState,
  Pb44DestJackId,
  Pb44MixerOutSelect,
  Pb44PatchCord,
  Pb44SessionState,
  Pb44SourceJackId,
} from '../../machines/yamahaMt44/Pb44PatchbayUnit';
import { MM30_GRAPHIC_EQ_FREQUENCIES_HZ } from '../../machines/yamahaMt44/YamahaMm30Config';
import { YAMAHA_MT44_CONFIG } from '../../machines/yamahaMt44/YamahaMt44Config';
import type {
  Mt44DolbyMode,
  Mt44TrackIndex,
  YamahaMt44SystemSessionExtension,
} from '../../machines/yamahaMt44/YamahaMt44Types';
import { createIdleStageMeterTelemetry } from '../../dsp/metering/ChannelMeter';
import type { KernelTelemetrySnapshot } from '../../dsp/tape/TapeCoreKernel';
import type { EngineLiveTelemetry } from '../../engine/AudioEngine';
import type {
  ProcessorRackSlotConfig,
  SendInsertTap,
  UniversalReturnChannelConfig,
} from '../../routing/UniversalRoutingTypes';
import type { TransportSnapshot } from '../../session/Session';
import { LinearFader } from '../controls/LinearFader';
import { RotaryKnob } from '../controls/RotaryKnob';
import { ChannelInputLedMeter } from '../meters/ChannelInputLedMeter';
import { MasterOutputLedMeter } from '../meters/MasterOutputLedMeter';

export interface YamahaChannelFxSendInfo {
  gain: number;
  insertTap: SendInsertTap;
}

export interface YamahaRb30RackViewProps {
  extension: YamahaMt44SystemSessionExtension;
  transport: TransportSnapshot;
  telemetry: KernelTelemetrySnapshot;
  subscribeLiveTelemetry?: (cb: (live: EngineLiveTelemetry) => void) => () => void;
  onUpdateExtension: (
    updater: (prev: YamahaMt44SystemSessionExtension) => YamahaMt44SystemSessionExtension
  ) => void;
  onPlay: () => void;
  onStop: () => void;
  onPause: () => void;
  onRecord: () => void;
  onRecordReady: () => void;
  onRewind: () => void;
  onFastForward: () => void;
  onZeroReturn: () => void;
  onResetCounter: () => void;
  onSetPitch: (fraction: number) => void;
  onSetZeroReturnMode: (mode: 'stop' | 'play') => void;
  onSetPhonesLevel: (level: number) => void;
  onOpenFxRoutingForPoint?: (pointId: string) => void;

  // Extensiones creativas universales C.A.S.E. (compartidas por todos los modelos)
  channelInputInsertSlotLists?: readonly (readonly ProcessorRackSlotConfig[])[];
  channelPostEqSlotLists?: readonly (readonly ProcessorRackSlotConfig[])[];
  channelFxSends?: readonly { fxA: YamahaChannelFxSendInfo; fxB: YamahaChannelFxSendInfo }[];
  channelFxCounts?: readonly number[];
  onSelectChannelSlotProcessor?: (
    channelIdx: number,
    slotId: string,
    processorType: UniversalProcessorType
  ) => void;
  onToggleChannelInsertBypass?: (slotId: string) => void;
  onEditChannelInsertSlot?: (channelIdx: number, slotId: string) => void;
  onSwapChannelPostEqInserts?: (channelIdx: number) => void;
  onChannelFxSendChange?: (
    channelIdx: number,
    busId: 'fx-bus-1' | 'fx-bus-2',
    patch: { gain?: number; insertTap?: SendInsertTap }
  ) => void;
  onFocusChannelFx?: (channelIdx: number) => void;
  onRestoreFactoryPreEq?: () => void;

  // Master FX A/B estéreo + Cadena de inserciones Master L/R (M1 / M2 / M3)
  masterFxASlots?: readonly ProcessorRackSlotConfig[];
  masterFxBSlots?: readonly ProcessorRackSlotConfig[];
  masterFxABusChainBypassed?: boolean;
  masterFxBBusChainBypassed?: boolean;
  masterFxAReturn?: UniversalReturnChannelConfig | null;
  masterFxBReturn?: UniversalReturnChannelConfig | null;
  onChangeMasterFxProcessor?: (
    busId: 'fx-bus-1' | 'fx-bus-2',
    processorType: UniversalProcessorType
  ) => void;
  onToggleMasterFxBypass?: (busId: 'fx-bus-1' | 'fx-bus-2') => void;
  onEditMasterFx?: (busId: 'fx-bus-1' | 'fx-bus-2') => void;
  onUpdateMasterFxReturn?: (
    returnId: 'return-1' | 'return-2',
    patch: Partial<UniversalReturnChannelConfig>
  ) => void;
  masterInsertSlots?: readonly ProcessorRackSlotConfig[];
  masterInsertChainBypassed?: boolean;
  onSelectMasterInsertProcessor?: (slotId: string, processorType: UniversalProcessorType) => void;
  onToggleMasterInsertBypass?: (slotId: string) => void;
  onEditMasterInsertSlot?: (slotId: string, slotIndex: number) => void;
  onToggleMasterChainBypass?: () => void;
}

const LED_SEGMENTS = YAMAHA_MT44_CONFIG.metering.segmentThresholdsDb.value;

const GRAPHIC_EQ_LABELS = ['63', '160', '400', '1k', '2.5k', '6.3k', '16k'] as const;

const PB44_SOURCES: readonly { id: Pb44SourceJackId; label: string; group: 'MM30' | 'MT44' }[] = [
  { id: 'mm30-tape-out-1', label: 'MM30 TOUT 1', group: 'MM30' },
  { id: 'mm30-tape-out-2', label: 'MM30 TOUT 2', group: 'MM30' },
  { id: 'mm30-tape-out-3', label: 'MM30 TOUT 3', group: 'MM30' },
  { id: 'mm30-tape-out-4', label: 'MM30 TOUT 4', group: 'MM30' },
  { id: 'mm30-line-out-l', label: 'MM30 BUS L', group: 'MM30' },
  { id: 'mm30-line-out-r', label: 'MM30 BUS R', group: 'MM30' },
  { id: 'mt44-line-out-1', label: 'MT44 OUT 1', group: 'MT44' },
  { id: 'mt44-line-out-2', label: 'MT44 OUT 2', group: 'MT44' },
  { id: 'mt44-line-out-3', label: 'MT44 OUT 3', group: 'MT44' },
  { id: 'mt44-line-out-4', label: 'MT44 OUT 4', group: 'MT44' },
];

const PB44_DESTS: readonly { id: Pb44DestJackId; label: string; group: 'MT44' | 'MM30' }[] = [
  { id: 'mt44-line-in-1', label: 'MT44 IN 1', group: 'MT44' },
  { id: 'mt44-line-in-2', label: 'MT44 IN 2', group: 'MT44' },
  { id: 'mt44-line-in-3', label: 'MT44 IN 3', group: 'MT44' },
  { id: 'mt44-line-in-4', label: 'MT44 IN 4', group: 'MT44' },
  { id: 'mm30-tape-in-1', label: 'MM30 TIN 1', group: 'MM30' },
  { id: 'mm30-tape-in-2', label: 'MM30 TIN 2', group: 'MM30' },
  { id: 'mm30-tape-in-3', label: 'MM30 TIN 3', group: 'MM30' },
  { id: 'mm30-tape-in-4', label: 'MM30 TIN 4', group: 'MM30' },
];

function computeMechanicalCounter3Digits(posMeters: number, zeroRefMeters: number): string {
  const hubR = 0.011;
  const thickness = 0.000015;
  const turns = (m: number) => {
    const r = Math.sqrt(hubR * hubR + (Math.max(0, m) * thickness) / Math.PI);
    return (r - hubR) / thickness;
  };
  const counts = Math.round((turns(posMeters) - turns(zeroRefMeters)) / 1.12);
  const wrapped = ((counts % 1000) + 1000) % 1000;
  return String(wrapped).padStart(3, '0');
}

function vuToDbApprox(vu: number): number {
  if (!Number.isFinite(vu) || vu <= 1e-4) return -60;
  return Math.max(-60, Math.min(12, 20 * Math.log10(vu)));
}

function computeBbdReadout(timeNorm: number): { delayMs: number; clockKhz: number } {
  const t = Math.max(0, Math.min(1, timeNorm));
  const minMs = 18;
  const maxMs = 102;
  const delayMs = minMs * Math.pow(maxMs / minMs, t);
  const clockKhz = 1024 / delayMs;
  return { delayMs, clockKhz };
}

function extractMm30State(ext: YamahaMt44SystemSessionExtension): Mm30SessionState {
  const raw = ext.mm30 as Partial<Mm30SessionState> | undefined;
  const def = createDefaultMm30SessionState();
  if (!raw || typeof raw !== 'object') return def;
  const channels = Array.isArray(raw.channels) && raw.channels.length === 4
    ? (raw.channels as [Mm30ChannelState, Mm30ChannelState, Mm30ChannelState, Mm30ChannelState])
    : def.channels;
  return {
    channels,
    auxInLevel: typeof raw.auxInLevel === 'number' ? raw.auxInLevel : def.auxInLevel,
    echo: raw.echo ? { ...def.echo, ...raw.echo } : def.echo,
    graphicEqEnabled:
      typeof raw.graphicEqEnabled === 'boolean' ? raw.graphicEqEnabled : def.graphicEqEnabled,
    graphicEqBandsDb:
      Array.isArray(raw.graphicEqBandsDb) && raw.graphicEqBandsDb.length === 7
        ? (raw.graphicEqBandsDb as Mm30SessionState['graphicEqBandsDb'])
        : def.graphicEqBandsDb,
    masterFader: typeof raw.masterFader === 'number' ? raw.masterFader : def.masterFader,
    phonesLevel: typeof raw.phonesLevel === 'number' ? raw.phonesLevel : def.phonesLevel,
  };
}

function extractPb44State(ext: YamahaMt44SystemSessionExtension): Pb44SessionState {
  const raw = ext.pb44 as Partial<Pb44SessionState> | undefined;
  const def = createDefaultPb44SessionState();
  if (!raw || typeof raw !== 'object') return def;
  return {
    mixerOutSelectors:
      Array.isArray(raw.mixerOutSelectors) && raw.mixerOutSelectors.length === 4
        ? (raw.mixerOutSelectors as Pb44SessionState['mixerOutSelectors'])
        : def.mixerOutSelectors,
    recAccessoryPatched:
      Array.isArray(raw.recAccessoryPatched) && raw.recAccessoryPatched.length === 4
        ? (raw.recAccessoryPatched as Pb44SessionState['recAccessoryPatched'])
        : def.recAccessoryPatched,
    replayAccessoryPatched:
      Array.isArray(raw.replayAccessoryPatched) && raw.replayAccessoryPatched.length === 4
        ? (raw.replayAccessoryPatched as Pb44SessionState['replayAccessoryPatched'])
        : def.replayAccessoryPatched,
    patchCords: Array.isArray(raw.patchCords) ? (raw.patchCords as Pb44PatchCord[]) : [],
  };
}

const FastLedBargraph: React.FC<{ label: string; db: number; compact?: boolean }> = ({
  label,
  db,
  compact = false,
}) => {
  return (
    <div className="flex flex-col items-center gap-0.5 select-none">
      <div
        className={`flex flex-col-reverse gap-[2px] bg-[#0b0d11] border border-[#2a303d] rounded-[2px] p-[3px] ${
          compact ? 'w-[18px]' : 'w-[22px]'
        }`}
        aria-label={`${label} ${db > -55 ? `${db.toFixed(1)} dB` : '-∞ dB'}`}
      >
        {LED_SEGMENTS.map((thresh) => {
          const isRed = thresh >= 0;
          const lit = db >= thresh;
          const bg = lit
            ? isRed
              ? 'bg-[#ef3b2d] shadow-[0_0_5px_rgba(239,59,45,0.75)]'
              : 'bg-[#22c55e] shadow-[0_0_4px_rgba(34,197,94,0.65)]'
            : isRed
            ? 'bg-[#331617]'
            : 'bg-[#122a1b]';
          return (
            <div
              key={thresh}
              title={`${thresh > 0 ? `+${thresh}` : thresh} dB`}
              className={`h-[4px] w-full rounded-[1px] transition-colors duration-75 ${bg}`}
            />
          );
        })}
      </div>
      <span className="text-[8.5px] font-mono tabular-nums text-[#9ea8b8] tracking-tight">
        {label}
      </span>
    </div>
  );
};

export const YamahaRb30RackView: React.FC<YamahaRb30RackViewProps> = ({
  extension,
  transport,
  telemetry,
  subscribeLiveTelemetry,
  onUpdateExtension,
  onPlay,
  onStop,
  onPause,
  onRecord,
  onRecordReady,
  onRewind,
  onFastForward,
  onZeroReturn,
  onResetCounter,
  onSetPitch,
  onSetZeroReturnMode,
  onSetPhonesLevel,
  onOpenFxRoutingForPoint,
  channelInputInsertSlotLists,
  channelPostEqSlotLists,
  channelFxSends,
  channelFxCounts,
  onSelectChannelSlotProcessor,
  onToggleChannelInsertBypass,
  onEditChannelInsertSlot,
  onSwapChannelPostEqInserts,
  onChannelFxSendChange,
  onFocusChannelFx,
  onRestoreFactoryPreEq,
  masterFxASlots,
  masterFxBSlots,
  masterFxABusChainBypassed = false,
  masterFxBBusChainBypassed = false,
  masterFxAReturn = null,
  masterFxBReturn = null,
  onChangeMasterFxProcessor,
  onToggleMasterFxBypass,
  onEditMasterFx,
  onUpdateMasterFxReturn,
  masterInsertSlots,
  masterInsertChainBypassed = false,
  onSelectMasterInsertProcessor,
  onToggleMasterInsertBypass,
  onEditMasterInsertSlot,
  onToggleMasterChainBypass,
}) => {
  const [pendingSourceJack, setPendingSourceJack] = useState<Pb44SourceJackId | null>(null);

  const preampCatalog = useMemo(() => listPreampHardwareModules(), []);
  const eqCatalog = useMemo(() => listEqualizerHardwareModules(), []);
  const monoInsertGroups = useMemo(() => {
    const monoCatalog = getMonoInsertCatalog();
    const cats: Array<{ key: UniversalProcessorDescriptor['category']; label: string }> = [
      { key: 'saturation', label: 'Distorsión, Overdrive y Fuzz' },
      { key: 'dynamics', label: 'Dinámica y Compresión' },
      { key: 'eq', label: 'Ecualización de Estudio' },
      { key: 'filter', label: 'Filtros, Auto-Wah y Ring Mod' },
      { key: 'pitch', label: 'Pitch y Octavadores' },
      { key: 'modulation', label: 'Modulación (Mono)' },
      { key: 'time', label: 'Delay y Reverb (Mono)' },
    ];
    return cats
      .map((cat) => ({
        ...cat,
        items: monoCatalog.filter((p) => p.category === cat.key && p.type !== 'bypass'),
      }))
      .filter((g) => g.items.length > 0);
  }, []);
  const stereoSendGroups = useMemo(() => {
    const stereoCatalog = getStereoMasterCatalog();
    const cats: Array<{ key: UniversalProcessorDescriptor['category']; label: string }> = [
      { key: 'time', label: 'Delay, Reverb y Rack (Estéreo)' },
      { key: 'modulation', label: 'Chorus, Flanger, Phaser y Mod (Estéreo)' },
      { key: 'spatial', label: 'Imagen Espacial (Estéreo)' },
      { key: 'saturation', label: 'Distorsión, Overdrive y Fuzz' },
      { key: 'pitch', label: 'Pitch y Octavadores' },
      { key: 'filter', label: 'Filtros, Auto-Wah y Ring Mod' },
      { key: 'dynamics', label: 'Compresión y Dinámica' },
      { key: 'eq', label: 'Ecualización de Estudio' },
    ];
    return cats
      .map((cat) => ({
        ...cat,
        items: stereoCatalog.filter((p) => p.category === cat.key && p.type !== 'bypass'),
      }))
      .filter((g) => g.items.length > 0);
  }, []);
  const masteringGroups = useMemo(() => {
    const stereoCatalog = getStereoMasterCatalog();
    const cats: Array<{ key: UniversalProcessorDescriptor['category']; label: string }> = [
      { key: 'eq', label: 'Ecualización y Mastering (Estéreo)' },
      { key: 'dynamics', label: 'Compresión, Limitación y Mastering' },
      { key: 'saturation', label: 'Saturación de Cinta, Calidez y Distorsión' },
      { key: 'spatial', label: 'Imagen Espacial M/S y Profundidad (Estéreo)' },
      { key: 'time', label: 'Reverb, Delay y Rack (Estéreo)' },
      { key: 'modulation', label: 'Chorus, Flanger, Phaser y Mod (Estéreo)' },
      { key: 'filter', label: 'Filtros, Auto-Wah y Ring Mod' },
      { key: 'pitch', label: 'Pitch y Octavadores' },
    ];
    return cats
      .map((cat) => ({
        ...cat,
        items: stereoCatalog.filter((p) => p.category === cat.key && p.type !== 'bypass'),
      }))
      .filter((g) => g.items.length > 0);
  }, []);

  const mt44 = extension.mt44;
  const mm30 = useMemo(() => extractMm30State(extension), [extension]);
  const pb44 = useMemo(() => extractPb44State(extension), [extension]);

  const hasCustomMm30PreOrEq = mm30.channels.some(
    (ch) =>
      (ch.preampModelId ?? 'yamaha-mt44') !== 'yamaha-mt44' ||
      (ch.eqModelId ?? 'yamaha-mt44') !== 'yamaha-mt44'
  );

  const isFourTrack = mt44.hasReflectiveFoil;
  const isRecordingState =
    transport.state === 'RECORD' ||
    transport.state === 'RECORD_PAUSE' ||
    transport.state === 'RECORD_READY';
  const pitchLockedByStereoRecord = !isFourTrack && isRecordingState;
  const counterDigits = computeMechanicalCounter3Digits(
    transport.positionMeters,
    transport.zeroReferenceMeters
  );
  const bbdReadout = computeBbdReadout(mm30.echo.time);
  const isMoving =
    transport.state === 'PLAY' ||
    transport.state === 'RECORD' ||
    transport.state === 'FAST_FORWARD' ||
    transport.state === 'REWIND' ||
    transport.state === 'ZERO_RETURN';

  const patchMt44 = (
    mutator: (prev: YamahaMt44SystemSessionExtension['mt44']) => YamahaMt44SystemSessionExtension['mt44']
  ) => {
    onUpdateExtension((prev) => ({
      ...prev,
      mt44: mutator(prev.mt44),
    }));
  };

  const patchMm30 = (mutator: (prev: Mm30SessionState) => Mm30SessionState) => {
    onUpdateExtension((prev) => ({
      ...prev,
      mm30: mutator(extractMm30State(prev)) as unknown as Record<string, unknown>,
    }));
  };

  const patchPb44 = (mutator: (prev: Pb44SessionState) => Pb44SessionState) => {
    onUpdateExtension((prev) => ({
      ...prev,
      pb44: mutator(extractPb44State(prev)) as unknown as Record<string, unknown>,
    }));
  };

  const handleTrackModeToggle = (idx: Mt44TrackIndex) => {
    if (!isFourTrack && idx >= 2) return;
    patchMt44((prev) => {
      const tracks = prev.tracks.map((tr, i) =>
        i === idx ? { ...tr, mode: tr.mode === 'rec' ? ('play' as const) : ('rec' as const) } : tr
      ) as YamahaMt44SystemSessionExtension['mt44']['tracks'];
      return { ...prev, tracks };
    });
  };

  const handleTrackDolby = (idx: Mt44TrackIndex, mode: Mt44DolbyMode) => {
    patchMt44((prev) => {
      const tracks = prev.tracks.map((tr, i) =>
        i === idx ? { ...tr, dolbyMode: mode } : tr
      ) as YamahaMt44SystemSessionExtension['mt44']['tracks'];
      return { ...prev, tracks };
    });
  };

  const handleTrackRecLevel = (idx: Mt44TrackIndex, val: number) => {
    patchMt44((prev) => {
      const tracks = prev.tracks.map((tr, i) =>
        i === idx ? { ...tr, recLevel: val } : tr
      ) as YamahaMt44SystemSessionExtension['mt44']['tracks'];
      return { ...prev, tracks };
    });
  };

  const handleMm30ChannelUpdate = (idx: number, patch: Partial<Mm30ChannelState>) => {
    patchMm30((prev) => {
      const channels = prev.channels.map((ch, i) =>
        i === idx ? { ...ch, ...patch } : ch
      ) as Mm30SessionState['channels'];
      return { ...prev, channels };
    });
  };

  const handleDestJackClick = (dest: Pb44DestJackId) => {
    if (pendingSourceJack) {
      patchPb44((prev) => {
        const filtered = prev.patchCords.filter((c) => c.to !== dest);
        return {
          ...prev,
          patchCords: [
            ...filtered,
            { id: `${pendingSourceJack}->${dest}`, from: pendingSourceJack, to: dest },
          ],
        };
      });
      setPendingSourceJack(null);
      return;
    }
    // Si ya tiene un cable conectado y no hay origen seleccionado, desconectarlo
    if (pb44.patchCords.some((c) => c.to === dest)) {
      patchPb44((prev) => ({
        ...prev,
        patchCords: prev.patchCords.filter((c) => c.to !== dest),
      }));
    }
  };

  return (
    <div
      data-testid="yamaha-rb30-rack"
      className="w-full bg-[#12151b] text-[#e8ecf4] p-2.5 flex flex-col gap-2.5 select-none"
    >
      {/* ═══ RB30 RACK FRAME HEADER ═══ */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#0c0e13] border border-[#2d3342] rounded-[3px]">
        <div className="flex items-center gap-2.5">
          <span className="font-display font-bold tracking-[0.18em] text-[12px] text-[#f3f5f8]">
            MAHAYA
          </span>
          <span className="px-1.5 py-0.5 text-[9.5px] font-mono font-bold bg-[#e66a17] text-[#140a03] rounded-[2px] tracking-wider">
            PRODUCER SERIES · RB30 RACK (1983)
          </span>
          <span className="hidden sm:inline text-[10px] font-mono text-[#9ba4b5]">
            MT44 4-TRACK + PB44 PATCHBAY + MM30 MIXER
          </span>
        </div>
        <div className="flex items-center gap-3 text-[10px] font-mono tabular-nums text-[#a7b1c2]">
          <span>4.75 cm/s (1⅞ ips)</span>
          <span className="text-[#454f63]">|</span>
          <span>CrO₂ 70 µs · BIAS 85 kHz</span>
          <span className="text-[#454f63]">|</span>
          <span className={isFourTrack ? 'text-[#22c55e]' : 'text-[#f59e0b]'}>
            {isFourTrack ? 'SENSOR: 4-TRACK FOIL' : 'SENSOR: STEREO CASSETTE'}
          </span>
        </div>
      </div>

      {/* ═══ TOP RACK TIER: MT44 RECORDER (LEFT) + PB44 PATCHBAY (RIGHT) ═══ */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.25fr_1fr] gap-2.5">
        {/* ───────── MODULE 1: MAHAYA MT44 MULTITRACK CASSETTE RECORDER ───────── */}
        <section
          aria-label="MAHAYA MT44 Multitrack Cassette Recorder"
          data-testid="yamaha-mt44-module"
          className="bg-[#181b23] border border-[#303747] rounded-[3px] flex flex-col overflow-hidden"
        >
          {/* MT44 Faceplate Header */}
          <div className="px-3 py-1.5 bg-[#101319] border-b-2 border-[#e66a17] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-display font-bold text-[12px] tracking-[0.14em] text-white">
                MT44
              </span>
              <span className="text-[9.5px] font-mono text-[#9ea8b8] uppercase">
                Multitrack Cassette Recorder · CM270A
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="mt44-optical-sensor-toggle"
                onClick={() =>
                  patchMt44((prev) => ({ ...prev, hasReflectiveFoil: !prev.hasReflectiveFoil }))
                }
                className={`px-2 py-0.5 text-[9.5px] font-mono font-semibold border rounded-[2px] cursor-pointer transition-colors ${
                  isFourTrack
                    ? 'bg-[#123320] border-[#22c55e] text-[#86efac]'
                    : 'bg-[#36260d] border-[#f59e0b] text-[#fde68a]'
                }`}
                title="Sensor óptico de lámina reflectante del MT44: alterna entre cassette 4 pistas y cassette estéreo convencional"
              >
                {isFourTrack ? '4-TRACK (FOIL)' : 'STEREO CASSETTE'}
              </button>
            </div>
          </div>

          <div className="p-2.5 grid grid-cols-1 md:grid-cols-[235px_1fr] gap-2.5 flex-1">
            {/* Cassette Bay + Counter + CM270A Transport */}
            <div className="bg-[#11141a] border border-[#282e3b] rounded-[3px] p-2 flex flex-col gap-2">
              {/* Cassette Window */}
              <div className="bg-[#0a0c10] border border-[#242a37] rounded-[3px] p-2 flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[9px] font-mono text-[#9ba4b5]">
                  <span>CrO₂ TYPE II · 70 µs</span>
                  <span className="text-[#f1f5f9] font-bold">{transport.state}</span>
                </div>
                <div className="flex items-center justify-around py-1.5">
                  <svg width="38" height="38" viewBox="0 0 40 40" className={isMoving ? 'animate-spin' : ''}>
                    <circle cx="20" cy="20" r="17" fill="#181c24" stroke="#475569" strokeWidth="1.5" />
                    <circle cx="20" cy="20" r="6" fill="#0b0d11" stroke="#cbd5e1" strokeWidth="1.2" />
                    <line x1="20" y1="7" x2="20" y2="14" stroke="#e66a17" strokeWidth="2" />
                    <line x1="20" y1="26" x2="20" y2="33" stroke="#94a3b8" strokeWidth="1.5" />
                    <line x1="7" y1="20" x2="14" y2="20" stroke="#94a3b8" strokeWidth="1.5" />
                    <line x1="26" y1="20" x2="33" y2="20" stroke="#94a3b8" strokeWidth="1.5" />
                  </svg>
                  <div className="flex flex-col items-center gap-0.5">
                    <div
                      data-testid="mt44-mechanical-counter"
                      className="px-2 py-0.5 bg-[#050608] border border-[#3a4254] rounded-[2px] font-mono tabular-nums text-[15px] font-bold tracking-[0.22em] text-[#f8fafc]"
                    >
                      {counterDigits}
                    </div>
                    <button
                      type="button"
                      onClick={onResetCounter}
                      className="px-1.5 py-[1px] text-[8.5px] font-mono uppercase bg-[#232834] hover:bg-[#2f3646] border border-[#3e475b] rounded-[2px] text-[#cbd5e1] cursor-pointer"
                    >
                      RESET
                    </button>
                  </div>
                  <svg width="38" height="38" viewBox="0 0 40 40" className={isMoving ? 'animate-spin' : ''}>
                    <circle cx="20" cy="20" r="17" fill="#181c24" stroke="#475569" strokeWidth="1.5" />
                    <circle cx="20" cy="20" r="6" fill="#0b0d11" stroke="#cbd5e1" strokeWidth="1.2" />
                    <line x1="20" y1="7" x2="20" y2="14" stroke="#e66a17" strokeWidth="2" />
                    <line x1="20" y1="26" x2="20" y2="33" stroke="#94a3b8" strokeWidth="1.5" />
                  </svg>
                </div>
              </div>

              {/* CM270A Transport Buttons */}
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={onRewind}
                  className={`py-1.5 text-[9.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                    transport.state === 'REWIND'
                      ? 'bg-[#e66a17] text-[#140a03] border-[#fb923c]'
                      : 'bg-[#222733] hover:bg-[#2c3342] text-[#e2e8f0] border-[#3a4357]'
                  }`}
                >
                  REW
                </button>
                <button
                  type="button"
                  onClick={onFastForward}
                  className={`py-1.5 text-[9.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                    transport.state === 'FAST_FORWARD'
                      ? 'bg-[#e66a17] text-[#140a03] border-[#fb923c]'
                      : 'bg-[#222733] hover:bg-[#2c3342] text-[#e2e8f0] border-[#3a4357]'
                  }`}
                >
                  FF
                </button>
                <button
                  type="button"
                  onClick={onStop}
                  className={`py-1.5 text-[9.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                    transport.state === 'STOP'
                      ? 'bg-[#475569] text-white border-[#94a3b8]'
                      : 'bg-[#222733] hover:bg-[#2c3342] text-[#e2e8f0] border-[#3a4357]'
                  }`}
                >
                  STOP
                </button>
                <button
                  type="button"
                  onClick={onPlay}
                  className={`py-1.5 text-[9.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                    transport.state === 'PLAY'
                      ? 'bg-[#16a34a] text-white border-[#4ade80]'
                      : 'bg-[#222733] hover:bg-[#2c3342] text-[#e2e8f0] border-[#3a4357]'
                  }`}
                >
                  PLAY
                </button>
                <button
                  type="button"
                  onClick={onPause}
                  className={`py-1.5 text-[9.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                    transport.state === 'PAUSE' || transport.state === 'RECORD_PAUSE'
                      ? 'bg-[#d97706] text-[#140a03] border-[#fbbf24]'
                      : 'bg-[#222733] hover:bg-[#2c3342] text-[#e2e8f0] border-[#3a4357]'
                  }`}
                >
                  REC/PAUSE
                </button>
                <button
                  type="button"
                  onClick={onRecord}
                  className={`py-1.5 text-[9.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                    transport.state === 'RECORD'
                      ? 'bg-[#dc2626] text-white border-[#f87171]'
                      : 'bg-[#3b1c1f] hover:bg-[#4e2226] text-[#fca5a5] border-[#7f1d1d]'
                  }`}
                >
                  REC
                </button>
              </div>

              {/* REC MUTE + ZERO STOP / ZERO PLAY */}
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  data-testid="mt44-rec-mute-btn"
                  onClick={() => {
                    if (transport.state !== 'RECORD') {
                      onRecordReady();
                    }
                    patchMt44((prev) => ({ ...prev, recMuteActive: !prev.recMuteActive }));
                  }}
                  className={`py-1 px-1.5 text-[9px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                    mt44.recMuteActive
                      ? 'bg-[#b91c1c] text-white border-[#f87171]'
                      : 'bg-[#1f2430] hover:bg-[#2a3140] text-[#cbd5e1] border-[#374052]'
                  }`}
                  title="REC MUTE físico: borra y graba silencio magnético con ruido CrO2/bias sin ceros digitales"
                >
                  {mt44.recMuteActive ? 'REC MUTE: ON' : 'REC MUTE'}
                </button>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const nextMode = mt44.zeroReturnMode === 'stop' ? 'play' : 'stop';
                      patchMt44((prev) => ({ ...prev, zeroReturnMode: nextMode }));
                      onSetZeroReturnMode(nextMode);
                    }}
                    className="flex-1 py-1 text-[8.5px] font-mono font-semibold bg-[#1f2430] hover:bg-[#2a3140] text-[#cbd5e1] border border-[#374052] rounded-[2px] cursor-pointer"
                  >
                    {mt44.zeroReturnMode === 'play' ? 'ZERO PLAY' : 'ZERO STOP'}
                  </button>
                  <button
                    type="button"
                    onClick={onZeroReturn}
                    className="px-1.5 py-1 text-[8.5px] font-mono font-bold bg-[#283040] hover:bg-[#354056] text-[#f8fafc] border border-[#475569] rounded-[2px] cursor-pointer"
                  >
                    RTZ
                  </button>
                </div>
              </div>

              {/* PITCH ±10% Control */}
              <div className="bg-[#0d1016] border border-[#262c38] rounded-[2px] px-2 py-1.5 flex flex-col gap-1">
                <div className="flex items-center justify-between text-[9px] font-mono">
                  <span className="text-[#9ba4b5]">PITCH ±10%</span>
                  <span
                    className={`tabular-nums font-bold ${
                      pitchLockedByStereoRecord ? 'text-[#f59e0b]' : 'text-[#e2e8f0]'
                    }`}
                  >
                    {pitchLockedByStereoRecord
                      ? 'LOCKED (0.0%)'
                      : `${mt44.requestedPitchFraction >= 0 ? '+' : ''}${(
                          mt44.requestedPitchFraction * 100
                        ).toFixed(1)}%`}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="MT44 Pitch Control"
                  min={-10}
                  max={10}
                  step={0.5}
                  disabled={pitchLockedByStereoRecord}
                  value={Number((mt44.requestedPitchFraction * 100).toFixed(1))}
                  onChange={(e) => {
                    const frac = Number(e.target.value) / 100;
                    patchMt44((prev) => ({ ...prev, requestedPitchFraction: frac }));
                    onSetPitch(frac);
                  }}
                  className="w-full accent-[#e66a17] cursor-pointer disabled:opacity-40"
                />
              </div>
            </div>

            {/* 4 Track Channels: Fast LED Bargraphs + PLAY/REC + REC LEVEL + Dolby OFF/B/C */}
            <div className="grid grid-cols-4 gap-1.5">
              {mt44.tracks.map((tr, i) => {
                const idx = i as Mt44TrackIndex;
                const activeInFmt = isFourTrack || idx < 2;
                const isRec = tr.mode === 'rec' && activeInFmt;
                const trkDb = vuToDbApprox(telemetry.trackLevels[idx] ?? 0);

                return (
                  <div
                    key={tr.trackNumber}
                    data-testid={`mt44-track-${tr.trackNumber}`}
                    className={`bg-[#11141a] border rounded-[3px] p-1.5 flex flex-col items-center justify-between gap-1.5 ${
                      activeInFmt ? 'border-[#2b3240]' : 'border-[#222630] opacity-55'
                    }`}
                  >
                    <div className="w-full flex items-center justify-between border-b border-[#252b38] pb-1">
                      <span className="text-[10px] font-display font-bold text-[#f1f5f9]">
                        TRK {tr.trackNumber}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full ${
                          !activeInFmt
                            ? 'bg-[#334155]'
                            : isRec
                            ? 'bg-[#ef4444] shadow-[0_0_6px_rgba(239,68,68,0.85)]'
                            : 'bg-[#22c55e] shadow-[0_0_5px_rgba(34,197,94,0.75)]'
                        }`}
                        title={!activeInFmt ? 'Inactiva en Stereo Cassette' : isRec ? 'REC (Rojo)' : 'PLAY (Verde)'}
                      />
                    </div>

                    {/* Fast LED Meter (-20..-3 Green, 0..+6 Red) */}
                    <FastLedBargraph label={`LED ${tr.trackNumber}`} db={trkDb} />

                    {/* PLAY / REC Switch */}
                    <button
                      type="button"
                      disabled={!activeInFmt}
                      data-testid={`mt44-track-${tr.trackNumber}-mode`}
                      onClick={() => handleTrackModeToggle(idx)}
                      className={`w-full py-1 text-[9.5px] font-mono font-bold border rounded-[2px] cursor-pointer disabled:cursor-not-allowed ${
                        !activeInFmt
                          ? 'bg-[#1a1d24] text-[#64748b] border-[#282e3b]'
                          : isRec
                          ? 'bg-[#b91c1c] text-white border-[#f87171]'
                          : 'bg-[#14532d] text-[#bbf7d0] border-[#22c55e]'
                      }`}
                    >
                      {!activeInFmt ? 'OFF' : isRec ? 'REC' : 'PLAY'}
                    </button>

                    {/* REC LEVEL Knob */}
                    <RotaryKnob
                      label="REC LVL"
                      value={tr.recLevel}
                      min={0}
                      max={1}
                      defaultValue={0.75}
                      step={0.01}
                      size="xs"
                      capColor="red"
                      darkPanel
                      disabled={!activeInFmt}
                      formatValue={(v) => (v * 10).toFixed(1)}
                      onChange={(v) => handleTrackRecLevel(idx, v)}
                    />

                    {/* Per-Track Dolby OFF / B / C (NE652 / NE654) */}
                    <div className="w-full flex flex-col gap-0.5">
                      <span className="text-[8px] font-mono text-center text-[#94a3b8]">
                        DOLBY NR
                      </span>
                      <div className="grid grid-cols-3 gap-[2px]">
                        {(['off', 'dolby-b', 'dolby-c'] as const).map((mode) => {
                          const label = mode === 'off' ? 'OFF' : mode === 'dolby-b' ? 'B' : 'C';
                          const selected = tr.dolbyMode === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              disabled={!activeInFmt}
                              data-testid={`mt44-track-${tr.trackNumber}-dolby-${label.toLowerCase()}`}
                              onClick={() => handleTrackDolby(idx, mode)}
                              className={`py-0.5 text-[8.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                                selected
                                  ? mode === 'off'
                                    ? 'bg-[#334155] text-white border-[#64748b]'
                                    : 'bg-[#e66a17] text-[#140a03] border-[#fdba74]'
                                  : 'bg-[#181c24] text-[#94a3b8] border-[#2a3140]'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ───────── MODULE 2: MAHAYA PB44 PASSIVE PATCHBAY ───────── */}
        <section
          aria-label="MAHAYA PB44 Passive Patchbay"
          data-testid="yamaha-pb44-module"
          className="bg-[#181b23] border border-[#303747] rounded-[3px] flex flex-col overflow-hidden"
        >
          <div className="px-3 py-1.5 bg-[#101319] border-b-2 border-[#64748b] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-display font-bold text-[12px] tracking-[0.14em] text-white">
                PB44
              </span>
              <span className="text-[9.5px] font-mono text-[#9ea8b8] uppercase">
                Passive Patchbay · Unity 0 dB
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[9px] font-mono tabular-nums text-[#94a3b8]">
                {pb44.patchCords.length} cable{pb44.patchCords.length === 1 ? '' : 's'}
              </span>
              {pb44.patchCords.length > 0 && (
                <button
                  type="button"
                  onClick={() => patchPb44((prev) => ({ ...prev, patchCords: [] }))}
                  className="px-1.5 py-0.5 text-[8.5px] font-mono bg-[#292e3b] hover:bg-[#373f52] border border-[#475569] rounded-[2px] text-[#e2e8f0] cursor-pointer"
                >
                  LIMPIAR
                </button>
              )}
            </div>
          </div>

          <div className="p-2.5 flex flex-col gap-2 flex-1">
            {/* 4 Per-Track MIXER OUT Selectors + Recording / Replay Accessory Switches */}
            <div className="grid grid-cols-4 gap-1.5">
              {([0, 1, 2, 3] as const).map((idx) => {
                const trackNum = idx + 1;
                const sel = pb44.mixerOutSelectors[idx];
                const recAcc = pb44.recAccessoryPatched[idx];
                const repAcc = pb44.replayAccessoryPatched[idx];
                return (
                  <div
                    key={trackNum}
                    className="bg-[#11141a] border border-[#2a3140] rounded-[3px] p-1.5 flex flex-col gap-1"
                  >
                    <span className="text-[9px] font-mono font-bold text-[#cbd5e1] text-center">
                      CH/TRK {trackNum}
                    </span>
                    <div className="grid grid-cols-3 gap-[2px]">
                      {(['tape-out', 'bus-l', 'bus-r'] as const).map((opt) => {
                        const lbl = opt === 'tape-out' ? 'TOUT' : opt === 'bus-l' ? 'L' : 'R';
                        const active = sel === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            data-testid={`pb44-track-${trackNum}-select-${opt}`}
                            onClick={() =>
                              patchPb44((prev) => {
                                const next = [...prev.mixerOutSelectors] as [
                                  Pb44MixerOutSelect,
                                  Pb44MixerOutSelect,
                                  Pb44MixerOutSelect,
                                  Pb44MixerOutSelect,
                                ];
                                next[idx] = opt;
                                return { ...prev, mixerOutSelectors: next };
                              })
                            }
                            className={`py-0.5 text-[8.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                              active
                                ? 'bg-[#3b82f6] text-white border-[#93c5fd]'
                                : 'bg-[#1a1f2b] text-[#94a3b8] border-[#2e3647]'
                            }`}
                          >
                            {lbl}
                          </button>
                        );
                      })}
                    </div>

                    {/* Recording Accessory Terminal */}
                    <button
                      type="button"
                      onClick={() => {
                        patchPb44((prev) => {
                          const next = [...prev.recAccessoryPatched] as [
                            boolean,
                            boolean,
                            boolean,
                            boolean,
                          ];
                          next[idx] = !next[idx];
                          return { ...prev, recAccessoryPatched: next };
                        });
                        if (!recAcc && onOpenFxRoutingForPoint) {
                          onOpenFxRoutingForPoint(`ch-${trackNum}:pre-record-bus`);
                        }
                      }}
                      className={`py-0.5 text-[8px] font-mono font-semibold border rounded-[2px] cursor-pointer ${
                        recAcc
                          ? 'bg-[#7c2d12] text-[#fed7aa] border-[#fb923c]'
                          : 'bg-[#181c24] text-[#94a3b8] border-[#2b3242]'
                      }`}
                      title="PB44 Recording System Accessory Terminal (inserción de FX C.A.S.E. hacia MT44 LINE IN)"
                    >
                      REC ACC: {recAcc ? 'FX' : 'NORM'}
                    </button>

                    {/* Replay Accessory Terminal */}
                    <button
                      type="button"
                      onClick={() => {
                        patchPb44((prev) => {
                          const next = [...prev.replayAccessoryPatched] as [
                            boolean,
                            boolean,
                            boolean,
                            boolean,
                          ];
                          next[idx] = !next[idx];
                          return { ...prev, replayAccessoryPatched: next };
                        });
                        if (!repAcc && onOpenFxRoutingForPoint) {
                          onOpenFxRoutingForPoint(`tape-${trackNum}:tape-playback`);
                        }
                      }}
                      className={`py-0.5 text-[8px] font-mono font-semibold border rounded-[2px] cursor-pointer ${
                        repAcc
                          ? 'bg-[#1e3a5f] text-[#bae6fd] border-[#38bdf8]'
                          : 'bg-[#181c24] text-[#94a3b8] border-[#2b3242]'
                      }`}
                      title="PB44 Replay System Accessory Terminal (inserción de FX C.A.S.E. desde MT44 LINE OUT)"
                    >
                      REP ACC: {repAcc ? 'FX' : 'NORM'}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Manual Patch Jack Matrix */}
            <div className="bg-[#101319] border border-[#282f3e] rounded-[3px] p-2 flex flex-col gap-1.5 flex-1">
              <div className="flex items-center justify-between text-[8.5px] font-mono text-[#94a3b8]">
                <span>JACKS DE SALIDA (ORIGEN) → CLIC EN DESTINO</span>
                {pendingSourceJack && (
                  <span className="text-[#fbbf24] font-bold">
                    CONECTANDO: {pendingSourceJack}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-5 gap-1">
                {PB44_SOURCES.map((src) => {
                  const isSelected = pendingSourceJack === src.id;
                  const isUsed = pb44.patchCords.some((c) => c.from === src.id);
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() =>
                        setPendingSourceJack((cur) => (cur === src.id ? null : src.id))
                      }
                      className={`px-1 py-1 text-[8px] font-mono font-semibold border rounded-[2px] truncate cursor-pointer ${
                        isSelected
                          ? 'bg-[#f59e0b] text-[#140a03] border-[#fde68a]'
                          : isUsed
                          ? 'bg-[#1f3b2e] text-[#86efac] border-[#22c55e]'
                          : 'bg-[#181c26] hover:bg-[#232938] text-[#cbd5e1] border-[#323b4d]'
                      }`}
                      title={`Origen PB44: ${src.label}`}
                    >
                      {src.label}
                    </button>
                  );
                })}
              </div>

              <div className="text-[8.5px] font-mono text-[#94a3b8] mt-0.5">
                JACKS DE ENTRADA (DESTINO · ROMPE NORMALIZACIÓN)
              </div>
              <div className="grid grid-cols-4 gap-1">
                {PB44_DESTS.map((dst) => {
                  const cord = pb44.patchCords.find((c) => c.to === dst.id);
                  return (
                    <button
                      key={dst.id}
                      type="button"
                      onClick={() => handleDestJackClick(dst.id)}
                      className={`px-1 py-1 text-[8px] font-mono font-semibold border rounded-[2px] truncate cursor-pointer ${
                        cord
                          ? 'bg-[#7c2d12] text-[#ffedd5] border-[#f97316]'
                          : pendingSourceJack
                          ? 'bg-[#1e293b] hover:bg-[#334155] text-[#f8fafc] border-[#f59e0b]'
                          : 'bg-[#141821] hover:bg-[#1e2432] text-[#94a3b8] border-[#2c3445]'
                      }`}
                      title={
                        cord
                          ? `Conectado: ${cord.from} → ${cord.to} (clic para desconectar)`
                          : `Destino PB44: ${dst.label}`
                      }
                    >
                      {dst.label}
                      {cord ? ' ●' : ''}
                    </button>
                  );
                })}
              </div>

              {pb44.patchCords.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1 border-t border-[#232938]">
                  {pb44.patchCords.map((cord) => (
                    <button
                      key={`${cord.from}->${cord.to}`}
                      type="button"
                      onClick={() =>
                        patchPb44((prev) => ({
                          ...prev,
                          patchCords: prev.patchCords.filter(
                            (c) => !(c.from === cord.from && c.to === cord.to)
                          ),
                        }))
                      }
                      className="px-1.5 py-0.5 text-[8px] font-mono bg-[#2a1d15] text-[#fdba74] border border-[#c2410c] rounded-[2px] cursor-pointer"
                      title="Clic para retirar cable"
                    >
                      {cord.from} → {cord.to} ×
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* ═══ BOTTOM RACK TIER: MODULE 3 — MAHAYA MM30 4-CHANNEL ANALOG MIXER ═══ */}
      <section
        aria-label="MAHAYA MM30 4-Channel Analog Mixer"
        data-testid="yamaha-mm30-module"
        className="bg-[#181b23] border border-[#303747] rounded-[3px] flex flex-col overflow-hidden"
      >
        <div className="px-3 py-1.5 bg-[#101319] border-b-2 border-[#e66a17] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-display font-bold text-[12px] tracking-[0.14em] text-white">
              MM30
            </span>
            <span className="text-[9.5px] font-mono text-[#9ea8b8] uppercase">
              4-Channel Analog Mixer · Internal BBD Echo (MN3008 / MN3101 / NE571N) · 7-Band Graphic EQ
            </span>
          </div>
          <div className="flex items-center gap-2 text-[9px] font-mono text-[#94a3b8]">
            {hasCustomMm30PreOrEq && (
              <button
                type="button"
                aria-label="Restaurar módulos PRE y EQ originales"
                onClick={() => {
                  if (onRestoreFactoryPreEq) {
                    onRestoreFactoryPreEq();
                  } else {
                    patchMm30((prev) => ({
                      ...prev,
                      channels: prev.channels.map((c) => ({
                        ...c,
                        preampModelId: 'yamaha-mt44',
                        eqModelId: 'yamaha-mt44',
                        trimDb: Math.max(0, Math.min(50, c.trimDb)),
                        toneDb: Math.max(-12, Math.min(12, c.toneDb)),
                        eqLowMidFreqHz: 250,
                        eqLowMidGainDb: 0,
                        eqMidHighFreqHz: 10000,
                        eqMidHighGainDb: Math.max(-12, Math.min(12, c.toneDb)),
                      })) as Mm30SessionState['channels'],
                    }));
                  }
                }}
                className="px-1.5 py-0.5 text-[8.5px] font-mono font-bold bg-[#2a1d15] hover:bg-[#3c271b] text-[#fdba74] border border-[#e66a17] rounded-[2px] cursor-pointer"
                title="Restaurar módulos PRE y EQ originales de fábrica del MM30 en los 4 canales"
              >
                PRE/EQ fábrica
              </button>
            )}
            <span>OUTS: TAPE OUT 1–4</span>
            <span>·</span>
            <span>LINE OUT L/R (-10 dB)</span>
            <span>·</span>
            <span>STEREO OUT L/R</span>
          </div>
        </div>

        <div className="p-2.5 grid grid-cols-1 xl:grid-cols-[2.05fr_0.72fr_0.95fr_0.68fr] gap-2">
          {/* 4 MM30 Channel Strips + Extensiones Creativas C.A.S.E. (PRE/EQ, Inserts Mono, FX A/B) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {mm30.channels.map((ch, idx) => {
              const isMicLine = ch.inputSource === 'mic-line';
              const isOverloaded = Boolean(telemetry.channelOverloadLeds[idx]);
              const resolvedPreamp = resolvePreampModuleConfig(
                ch.preampModelId ?? 'yamaha-mt44',
                YAMAHA_MM30_CONFIG.preamp
              );
              const resolvedEq = resolveEqualizerModuleConfig(
                ch.eqModelId ?? 'yamaha-mt44',
                YAMAHA_MM30_CONFIG.channelTone
              );
              const activePreampId = resolvedPreamp.modelId;
              const activeEqId = resolvedEq.modelId;
              const trimMaxDb = resolvedPreamp.config.trimRangeDb.value;
              const eqCfg = resolvedEq.config;
              const eqGainLimit = eqCfg.gainRangeDb.value;
              const eqTopo = eqCfg.topology ?? 'single-band-high-shelf';
              const isSingleTone = eqTopo === 'single-band-high-shelf';
              const isBaxandall = eqTopo === 'two-band-shelving';
              const isBassTreble = eqTopo === 'two-band-bass-treble';
              const isShelfPeak = eqTopo === 'two-band-shelf-peak';

              const inSlots = channelInputInsertSlotLists?.[idx] ?? [];
              const primaryInSlot: ProcessorRackSlotConfig = inSlots[0] ?? {
                id: `slot-ch${ch.channelNumber}-access`,
                label: `CH ${ch.channelNumber} · Insert Input`,
                processorType: 'bypass',
                bypassed: false,
                params: {},
              };
              const inHasProc = primaryInSlot.processorType !== 'bypass';
              const inDesc = getProcessorDescriptor(primaryInSlot.processorType);

              const rawPostEq = channelPostEqSlotLists?.[idx] ?? [];
              const postEqSlots: ProcessorRackSlotConfig[] = [
                rawPostEq[0] ?? {
                  id: `slot-ch${ch.channelNumber}-posteq-1`,
                  label: `CH ${ch.channelNumber} · Insert Post EQ 1`,
                  processorType: 'bypass',
                  bypassed: false,
                  params: {},
                },
                rawPostEq[1] ?? {
                  id: `slot-ch${ch.channelNumber}-posteq-2`,
                  label: `CH ${ch.channelNumber} · Insert Post EQ 2`,
                  processorType: 'bypass',
                  bypassed: false,
                  params: {},
                },
              ];

              const chSendA: YamahaChannelFxSendInfo = channelFxSends?.[idx]?.fxA ?? {
                gain: 0,
                insertTap: 'post-fx2',
              };
              const chSendB: YamahaChannelFxSendInfo = channelFxSends?.[idx]?.fxB ?? {
                gain: 0,
                insertTap: 'post-fx2',
              };
              const fxCount = channelFxCounts?.[idx] ?? 0;

              return (
                <div
                  key={ch.channelNumber}
                  data-testid={`mm30-channel-${ch.channelNumber}`}
                  className="bg-[#11141a] border border-[#2a3140] rounded-[3px] p-1.5 flex flex-col items-center gap-1.5"
                >
                  <div className="w-full flex items-center justify-between border-b border-[#252c39] pb-1">
                    <span className="text-[10px] font-display font-bold text-[#f8fafc]">
                      CH {ch.channelNumber}
                    </span>
                    <div className="flex items-center gap-1">
                      {onFocusChannelFx && (
                        <button
                          type="button"
                          onClick={() => onFocusChannelFx(idx)}
                          title={`Abrir Rack FX para Canal ${ch.channelNumber}`}
                          className="px-1 py-0 text-[7px] font-mono font-bold bg-[#1c2230] hover:bg-[#2a3347] text-[#cbd5e1] border border-[#384359] rounded-[2px] cursor-pointer"
                        >
                          {fxCount > 0 ? `FX (${fxCount})` : 'FX'}
                        </button>
                      )}
                      <span
                        className={`px-1 text-[8px] font-mono font-bold rounded-[2px] ${
                          isOverloaded
                            ? 'bg-[#dc2626] text-white'
                            : 'bg-[#1c212c] text-[#64748b]'
                        }`}
                      >
                        OL
                      </span>
                    </div>
                  </div>

                  {/* Input Source: MIC/LINE | TAPE | OFF */}
                  <div className="w-full grid grid-cols-3 gap-[2px]">
                    {(['mic-line', 'tape', 'off'] as const).map((src) => {
                      const lbl = src === 'mic-line' ? 'MIC' : src === 'tape' ? 'TAPE' : 'OFF';
                      const active = ch.inputSource === src;
                      return (
                        <button
                          key={src}
                          type="button"
                          onClick={() =>
                            handleMm30ChannelUpdate(idx, {
                              inputSource: src as Mm30ChannelInputSource,
                            })
                          }
                          className={`py-0.5 text-[8px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                            active
                              ? src === 'off'
                                ? 'bg-[#334155] text-white border-[#64748b]'
                                : 'bg-[#e66a17] text-[#140a03] border-[#fdba74]'
                              : 'bg-[#181c24] text-[#94a3b8] border-[#2a3140]'
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>

                  {/* PREAMP MODULE SELECTOR + TRIM */}
                  <div className="w-full flex flex-col items-center gap-1 border-b border-[#222836] pb-1">
                    <div className="w-full flex items-center justify-between text-[7px] font-mono text-[#94a3b8]">
                      <span>PRE</span>
                      <span className="text-[#cbd5e1] truncate">
                        {resolvedPreamp.shortName}
                      </span>
                    </div>
                    <select
                      aria-label={`Preamplificador canal ${ch.channelNumber}`}
                      data-testid={`mm30-channel-${ch.channelNumber}-preamp-select`}
                      value={activePreampId}
                      onChange={(e) => {
                        const nextId = e.target.value as MachineId;
                        const nextPre = resolvePreampModuleConfig(
                          nextId,
                          YAMAHA_MM30_CONFIG.preamp
                        );
                        handleMm30ChannelUpdate(idx, {
                          preampModelId: nextPre.modelId,
                          trimDb: Math.max(
                            0,
                            Math.min(nextPre.config.trimRangeDb.value, ch.trimDb)
                          ),
                        });
                      }}
                      title={`Seleccionar módulo PRE independiente para CH ${ch.channelNumber}`}
                      className="w-full bg-[#0b0e14] text-[#e2e8f0] border border-[#323b4d] rounded-[2px] px-1 py-[1px] text-[7.5px] font-mono cursor-pointer"
                    >
                      {preampCatalog.map((mod) => (
                        <option key={mod.modelId} value={mod.modelId}>
                          {mod.shortName} ({mod.releaseYear})
                        </option>
                      ))}
                    </select>
                    <RotaryKnob
                      label={`TRIM ${trimMaxDb}`}
                      value={Math.min(trimMaxDb, ch.trimDb)}
                      min={0}
                      max={trimMaxDb}
                      defaultValue={0}
                      step={1}
                      size="xs"
                      capColor="red"
                      darkPanel
                      disabled={!isMicLine}
                      formatValue={(v) => `${Math.round(v)}dB`}
                      onChange={(v) => handleMm30ChannelUpdate(idx, { trimDb: v })}
                    />
                  </div>

                  {/* INSERT INPUT (POST-PRE, MONO) */}
                  <div className="w-full flex flex-col gap-[2px] border-b border-[#222836] pb-1">
                    <span className="text-[7px] font-mono font-bold text-[#94a3b8] tracking-wider">
                      INS IN (POST-PRE)
                    </span>
                    <div className="flex items-center gap-[2px] w-full">
                      <select
                        aria-label={`Insert Input canal ${ch.channelNumber}`}
                        data-testid={`channel-${ch.channelNumber}-insert-select`}
                        data-bypass={!inHasProc || primaryInSlot.bypassed ? 'true' : 'false'}
                        value={primaryInSlot.processorType}
                        disabled={!onSelectChannelSlotProcessor}
                        onChange={(e) =>
                          onSelectChannelSlotProcessor?.(
                            idx,
                            primaryInSlot.id,
                            e.target.value as UniversalProcessorType
                          )
                        }
                        title="INSERT INPUT mono individual del canal (después de PRE y antes de EQ)"
                        className={`flex-1 min-w-0 bg-[#0b0e14] border rounded-[2px] px-1 py-[1px] text-[7px] font-mono cursor-pointer ${
                          !inHasProc || primaryInSlot.bypassed
                            ? 'text-[#64748b] border-[#283040]'
                            : 'text-[#e2e8f0] border-[#475569]'
                        }`}
                      >
                        <option value="bypass">Bypass</option>
                        {monoInsertGroups.map((group) => (
                          <optgroup key={group.key} label={group.label}>
                            {group.items.map((opt) => (
                              <option key={opt.type} value={opt.type}>
                                {opt.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                      {inHasProc && onEditChannelInsertSlot && (
                        <button
                          type="button"
                          data-testid={`channel-${ch.channelNumber}-insert-edit-0`}
                          onClick={() => onEditChannelInsertSlot(idx, primaryInSlot.id)}
                          title={`Editar ${inDesc.name}`}
                          className="px-1 py-0 text-[6.5px] font-mono font-bold bg-[#1f2636] hover:bg-[#2c364d] text-[#e2e8f0] border border-[#3e4a63] rounded-[2px] cursor-pointer shrink-0"
                        >
                          Ed.
                        </button>
                      )}
                      {inHasProc && onToggleChannelInsertBypass && (
                        <button
                          type="button"
                          data-testid={`channel-${ch.channelNumber}-insert-input-bypass`}
                          onClick={() => onToggleChannelInsertBypass(primaryInSlot.id)}
                          className={`px-1 py-0 text-[6.5px] font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                            primaryInSlot.bypassed
                              ? 'bg-[#1a1f2b] text-[#94a3b8] border-[#334155]'
                              : 'bg-[#16a34a] text-white border-[#4ade80]'
                          }`}
                        >
                          {primaryInSlot.bypassed ? 'BYP' : 'ON'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* EQ MODULE SELECTOR + ADAPTIVE CONTROLS */}
                  <div className="w-full flex flex-col items-center gap-1 border-b border-[#222836] pb-1">
                    <div className="w-full flex items-center justify-between text-[7px] font-mono text-[#94a3b8]">
                      <span>EQ</span>
                      <span className="text-[#cbd5e1] truncate">
                        {isSingleTone
                          ? 'TONE 10k'
                          : isShelfPeak
                          ? '300Hz/4kHz'
                          : isBassTreble
                          ? 'BASS/TREBLE'
                          : isBaxandall
                          ? 'BAXANDALL'
                          : 'PARAMÉTRICO'}
                      </span>
                    </div>
                    <select
                      aria-label={`Ecualizador canal ${ch.channelNumber}`}
                      data-testid={`mm30-channel-${ch.channelNumber}-eq-select`}
                      value={activeEqId}
                      onChange={(e) => {
                        const nextId = e.target.value as MachineId;
                        const nextResolved = resolveEqualizerModuleConfig(
                          nextId,
                          YAMAHA_MM30_CONFIG.channelTone
                        );
                        const nCfg = nextResolved.config;
                        const nLimit = nCfg.gainRangeDb.value;
                        const isFixed =
                          nCfg.topology === 'two-band-shelving' ||
                          nCfg.topology === 'two-band-bass-treble' ||
                          nCfg.topology === 'two-band-shelf-peak' ||
                          nCfg.topology === 'single-band-high-shelf';
                        const curHi = ch.eqMidHighGainDb ?? ch.toneDb;
                        const curLo = ch.eqLowMidGainDb ?? 0;
                        handleMm30ChannelUpdate(idx, {
                          eqModelId: nextResolved.modelId,
                          toneDb: Math.max(-12, Math.min(12, curHi)),
                          eqLowMidGainDb: Math.max(-nLimit, Math.min(nLimit, curLo)),
                          eqMidHighGainDb: Math.max(-nLimit, Math.min(nLimit, curHi)),
                          eqLowMidFreqHz: isFixed
                            ? nCfg.lowShelfCornerHz?.value ?? 100
                            : Math.max(
                                nCfg.lowMidMinHz.value,
                                Math.min(nCfg.lowMidMaxHz.value, ch.eqLowMidFreqHz ?? 250)
                              ),
                          eqMidHighFreqHz: isFixed
                            ? nCfg.highPeakCenterHz?.value ??
                              nCfg.highShelfCornerHz?.value ??
                              10000
                            : Math.max(
                                nCfg.midHighMinHz.value,
                                Math.min(nCfg.midHighMaxHz.value, ch.eqMidHighFreqHz ?? 3000)
                              ),
                        });
                      }}
                      title={`Seleccionar módulo EQ independiente para CH ${ch.channelNumber}`}
                      className="w-full bg-[#0b0e14] text-[#e2e8f0] border border-[#323b4d] rounded-[2px] px-1 py-[1px] text-[7.5px] font-mono cursor-pointer"
                    >
                      {eqCatalog.map((mod) => (
                        <option key={mod.modelId} value={mod.modelId}>
                          {mod.shortName} ·{' '}
                          {mod.topology === 'single-band-high-shelf'
                            ? 'TONE 10k'
                            : mod.topology === 'two-band-shelf-peak'
                            ? '300Hz/4kHz'
                            : mod.topology === 'two-band-bass-treble'
                            ? 'Bass/Treble'
                            : mod.topology === 'two-band-shelving'
                            ? 'Baxandall'
                            : 'Paramétrico'}
                        </option>
                      ))}
                    </select>

                    {isSingleTone ? (
                      <RotaryKnob
                        label="TONE 10k"
                        value={ch.toneDb}
                        min={-12}
                        max={12}
                        defaultValue={0}
                        step={0.5}
                        size="xs"
                        capColor="amber"
                        centerDetent
                        darkPanel
                        formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                        onChange={(v) =>
                          handleMm30ChannelUpdate(idx, { toneDb: v, eqMidHighGainDb: v })
                        }
                      />
                    ) : isShelfPeak || isBaxandall || isBassTreble ? (
                      <div className="grid grid-cols-2 gap-0.5 place-items-center w-full">
                        <RotaryKnob
                          label={isShelfPeak ? 'HIGH 4k' : 'TREBLE 10k'}
                          value={Math.max(
                            -eqGainLimit,
                            Math.min(eqGainLimit, ch.eqMidHighGainDb ?? ch.toneDb)
                          )}
                          min={-eqGainLimit}
                          max={eqGainLimit}
                          defaultValue={0}
                          step={0.5}
                          size="xs"
                          capColor="amber"
                          centerDetent
                          darkPanel
                          formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                          onChange={(v) =>
                            handleMm30ChannelUpdate(idx, {
                              eqMidHighGainDb: v,
                              toneDb: Math.max(-12, Math.min(12, v)),
                            })
                          }
                        />
                        <RotaryKnob
                          label={isShelfPeak ? 'LOW 300' : 'BASS 100'}
                          value={Math.max(
                            -eqGainLimit,
                            Math.min(eqGainLimit, ch.eqLowMidGainDb ?? 0)
                          )}
                          min={-eqGainLimit}
                          max={eqGainLimit}
                          defaultValue={0}
                          step={0.5}
                          size="xs"
                          capColor="amber"
                          centerDetent
                          darkPanel
                          formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                          onChange={(v) => handleMm30ChannelUpdate(idx, { eqLowMidGainDb: v })}
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-0.5 place-items-center w-full">
                        <RotaryKnob
                          label="HI FREQ"
                          value={Math.max(
                            eqCfg.midHighMinHz.value,
                            Math.min(eqCfg.midHighMaxHz.value, ch.eqMidHighFreqHz ?? 3000)
                          )}
                          min={eqCfg.midHighMinHz.value}
                          max={eqCfg.midHighMaxHz.value}
                          defaultValue={3000}
                          step={50}
                          size="xs"
                          capColor="blue"
                          darkPanel
                          formatValue={(v) =>
                            v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v.toFixed(0)}Hz`
                          }
                          onChange={(v) => handleMm30ChannelUpdate(idx, { eqMidHighFreqHz: v })}
                        />
                        <RotaryKnob
                          label={`HI ±${eqGainLimit}`}
                          value={Math.max(
                            -eqGainLimit,
                            Math.min(eqGainLimit, ch.eqMidHighGainDb ?? 0)
                          )}
                          min={-eqGainLimit}
                          max={eqGainLimit}
                          defaultValue={0}
                          step={0.5}
                          size="xs"
                          capColor="amber"
                          centerDetent
                          darkPanel
                          formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                          onChange={(v) => handleMm30ChannelUpdate(idx, { eqMidHighGainDb: v })}
                        />
                        <RotaryKnob
                          label="LO FREQ"
                          value={Math.max(
                            eqCfg.lowMidMinHz.value,
                            Math.min(eqCfg.lowMidMaxHz.value, ch.eqLowMidFreqHz ?? 250)
                          )}
                          min={eqCfg.lowMidMinHz.value}
                          max={eqCfg.lowMidMaxHz.value}
                          defaultValue={250}
                          step={10}
                          size="xs"
                          capColor="blue"
                          darkPanel
                          formatValue={(v) =>
                            v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v.toFixed(0)}`
                          }
                          onChange={(v) => handleMm30ChannelUpdate(idx, { eqLowMidFreqHz: v })}
                        />
                        <RotaryKnob
                          label={`LO ±${eqGainLimit}`}
                          value={Math.max(
                            -eqGainLimit,
                            Math.min(eqGainLimit, ch.eqLowMidGainDb ?? 0)
                          )}
                          min={-eqGainLimit}
                          max={eqGainLimit}
                          defaultValue={0}
                          step={0.5}
                          size="xs"
                          capColor="amber"
                          centerDetent
                          darkPanel
                          formatValue={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}`}
                          onChange={(v) => handleMm30ChannelUpdate(idx, { eqLowMidGainDb: v })}
                        />
                      </div>
                    )}
                  </div>

                  {/* INSERT POST EQ 1 & 2 (MONO) */}
                  <div className="w-full flex flex-col gap-[2px] border-b border-[#222836] pb-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[7px] font-mono font-bold text-[#94a3b8] tracking-wider">
                        INS POST EQ 1 / 2
                      </span>
                      {onSwapChannelPostEqInserts && (
                        <button
                          type="button"
                          data-testid={`channel-${ch.channelNumber}-posteq-swap-btn`}
                          onClick={() => onSwapChannelPostEqInserts(idx)}
                          title="Intercambiar orden INSERT POST EQ 1 ↔ 2"
                          className="px-1 py-0 text-[6.5px] font-mono font-bold bg-[#1c2230] hover:bg-[#2a3347] text-[#cbd5e1] border border-[#384359] rounded-[2px] cursor-pointer"
                        >
                          1⇄2
                        </button>
                      )}
                    </div>
                    {postEqSlots.map((slot, sIdx) => {
                      const slotNum = sIdx + 1;
                      const hasProc = slot.processorType !== 'bypass';
                      const desc = getProcessorDescriptor(slot.processorType);
                      return (
                        <div key={slot.id} className="flex items-center gap-[2px] w-full">
                          <span className="text-[6.5px] font-mono font-bold text-[#94a3b8] w-2 text-center shrink-0">
                            {slotNum}
                          </span>
                          <select
                            aria-label={`Insert Post EQ ${slotNum} canal ${ch.channelNumber}`}
                            data-testid={`channel-${ch.channelNumber}-posteq-${slotNum}-select`}
                            data-bypass={!hasProc || slot.bypassed ? 'true' : 'false'}
                            value={slot.processorType}
                            disabled={!onSelectChannelSlotProcessor}
                            onChange={(e) =>
                              onSelectChannelSlotProcessor?.(
                                idx,
                                slot.id,
                                e.target.value as UniversalProcessorType
                              )
                            }
                            className={`flex-1 min-w-0 bg-[#0b0e14] border rounded-[2px] px-1 py-[1px] text-[7px] font-mono cursor-pointer ${
                              !hasProc || slot.bypassed
                                ? 'text-[#64748b] border-[#283040]'
                                : 'text-[#e2e8f0] border-[#475569]'
                            }`}
                          >
                            <option value="bypass">Bypass</option>
                            {monoInsertGroups.map((group) => (
                              <optgroup key={group.key} label={group.label}>
                                {group.items.map((opt) => (
                                  <option key={opt.type} value={opt.type}>
                                    {opt.name}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                          </select>
                          {hasProc && onEditChannelInsertSlot && (
                            <button
                              type="button"
                              data-testid={`channel-${ch.channelNumber}-posteq-${slotNum}-edit`}
                              onClick={() => onEditChannelInsertSlot(idx, slot.id)}
                              title={`Editar ${desc.name}`}
                              className="px-1 py-0 text-[6.5px] font-mono font-bold bg-[#1f2636] hover:bg-[#2c364d] text-[#e2e8f0] border border-[#3e4a63] rounded-[2px] cursor-pointer shrink-0"
                            >
                              Ed.
                            </button>
                          )}
                          {hasProc && onToggleChannelInsertBypass && (
                            <button
                              type="button"
                              data-testid={`channel-${ch.channelNumber}-posteq-${slotNum}-bypass`}
                              onClick={() => onToggleChannelInsertBypass(slot.id)}
                              className={`px-1 py-0 text-[6.5px] font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                                slot.bypassed
                                  ? 'bg-[#1a1f2b] text-[#94a3b8] border-[#334155]'
                                  : 'bg-[#16a34a] text-white border-[#4ade80]'
                              }`}
                            >
                              {slot.bypassed ? 'BYP' : 'ON'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* ENVÍOS UNIVERSALES FX A / FX B (POST-FADER) */}
                  <div className="w-full flex flex-col gap-[2px] border-b border-[#222836] pb-1">
                    <span className="text-[7px] font-mono font-bold text-[#94a3b8] tracking-wider text-center">
                      ENVÍOS FX A / FX B
                    </span>
                    <div className="grid grid-cols-2 gap-1 w-full">
                      {(
                        [
                          {
                            busId: 'fx-bus-1' as const,
                            label: 'FX A',
                            testKey: 'fxa',
                            send: chSendA,
                            cap: 'amber' as const,
                          },
                          {
                            busId: 'fx-bus-2' as const,
                            label: 'FX B',
                            testKey: 'fxb',
                            send: chSendB,
                            cap: 'blue' as const,
                          },
                        ] as const
                      ).map((item) => {
                        const tapVal: 'pre-insert' | 'post-fx1' | 'post-fx2' =
                          item.send.insertTap === 'pre-insert'
                            ? 'pre-insert'
                            : item.send.insertTap === 'post-fx1'
                            ? 'post-fx1'
                            : 'post-fx2';
                        return (
                          <div key={item.busId} className="flex flex-col items-center gap-[2px]">
                            <RotaryKnob
                              label={item.label}
                              value={item.send.gain}
                              min={0}
                              max={1.2}
                              defaultValue={0}
                              step={0.02}
                              size="xs"
                              capColor={item.cap}
                              darkPanel
                              formatValue={(v) => `${Math.round(v * 100)}%`}
                              onChange={(v) =>
                                onChannelFxSendChange?.(idx, item.busId, { gain: v })
                              }
                            />
                            <select
                              aria-label={`Toma ${item.label} canal ${ch.channelNumber}`}
                              data-testid={`channel-${ch.channelNumber}-${item.testKey}-tap-select`}
                              value={tapVal}
                              disabled={!onChannelFxSendChange}
                              onChange={(e) =>
                                onChannelFxSendChange?.(idx, item.busId, {
                                  insertTap: e.target.value as SendInsertTap,
                                })
                              }
                              className="w-full bg-[#0b0e14] text-[#cbd5e1] border border-[#2c3445] rounded-[2px] px-0.5 py-0 text-[6.5px] font-mono text-center cursor-pointer"
                            >
                              <option value="pre-insert">PRE FX</option>
                              <option value="post-fx1">POST FX1</option>
                              <option value="post-fx2">POST FX2</option>
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* MM30 Native ECHO Send (BBD) + PAN */}
                  <div className="flex items-center justify-center gap-1">
                    <RotaryKnob
                      label="ECHO"
                      value={ch.echoSend}
                      min={0}
                      max={1}
                      defaultValue={0}
                      step={0.01}
                      size="xs"
                      capColor="green"
                      darkPanel
                      formatValue={(v) => (v * 10).toFixed(0)}
                      onChange={(v) => handleMm30ChannelUpdate(idx, { echoSend: v })}
                    />
                    <RotaryKnob
                      label="PAN"
                      value={ch.pan}
                      min={-1}
                      max={1}
                      defaultValue={0}
                      step={0.05}
                      size="xs"
                      capColor="dark-blue"
                      centerDetent
                      darkPanel
                      formatValue={(v) =>
                        Math.abs(v) < 0.04 ? 'C' : v < 0 ? `L${Math.round(-v * 10)}` : `R${Math.round(v * 10)}`
                      }
                      onChange={(v) => handleMm30ChannelUpdate(idx, { pan: v })}
                    />
                  </div>

                  {/* Channel Fader + Individual Input LED Meter */}
                  <div className="w-full flex items-start justify-center gap-1">
                    <div className="flex-1 min-w-[46px]">
                      <LinearFader
                        label={`CH ${ch.channelNumber}`}
                        value={ch.fader}
                        defaultValue={0.75}
                        compact
                        onChange={(v) => handleMm30ChannelUpdate(idx, { fader: v })}
                      />
                    </div>
                    <ChannelInputLedMeter
                      channelNumber={ch.channelNumber}
                      initialMeter={
                        telemetry.channelMeters[idx]?.input ?? createIdleStageMeterTelemetry()
                      }
                      subscribeLiveTelemetry={subscribeLiveTelemetry}
                      sourceLabel={
                        ch.inputSource === 'off'
                          ? 'OFF'
                          : ch.inputSource === 'tape'
                            ? 'TAPE'
                            : 'MIC/LN'
                      }
                      darkPanel
                    />
                  </div>

                  {/* MUTE */}
                  <button
                    type="button"
                    onClick={() => handleMm30ChannelUpdate(idx, { mute: !ch.mute })}
                    className={`w-full py-0.5 text-[8.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                      ch.mute
                        ? 'bg-[#991b1b] text-white border-[#f87171]'
                        : 'bg-[#1a1f2a] text-[#94a3b8] border-[#2d3546]'
                    }`}
                  >
                    {ch.mute ? 'MUTED' : 'MUTE'}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Internal BBD Echo Section (MN3008 + MN3101 + NE571N) */}
          <div
            data-testid="mm30-bbd-echo-section"
            className="bg-[#11141a] border border-[#2a3140] rounded-[3px] p-2 flex flex-col justify-between gap-2"
          >
            <div className="flex items-center justify-between border-b border-[#252c39] pb-1">
              <div className="flex flex-col">
                <span className="text-[10px] font-display font-bold text-[#f8fafc] tracking-wider">
                  ANALOG BBD ECHO
                </span>
                <span className="text-[8px] font-mono text-[#94a3b8]">
                  MN3008 (2048) · MN3101 · NE571N
                </span>
              </div>
              <button
                type="button"
                data-testid="mm30-bbd-toggle"
                onClick={() =>
                  patchMm30((prev) => ({
                    ...prev,
                    echo: { ...prev.echo, enabled: !prev.echo.enabled },
                  }))
                }
                className={`px-2 py-0.5 text-[9px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                  mm30.echo.enabled
                    ? 'bg-[#16a34a] text-white border-[#4ade80]'
                    : 'bg-[#1e2430] text-[#94a3b8] border-[#333c4e]'
                }`}
              >
                {mm30.echo.enabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1 place-items-center py-1">
              <RotaryKnob
                label="TIME"
                value={mm30.echo.time}
                min={0}
                max={1}
                defaultValue={0.45}
                step={0.01}
                size="sm"
                capColor="amber"
                darkPanel
                formatValue={() => `${bbdReadout.delayMs.toFixed(0)}ms`}
                onChange={(v) =>
                  patchMm30((prev) => ({ ...prev, echo: { ...prev.echo, time: v } }))
                }
              />
              <RotaryKnob
                label="REPEAT"
                value={mm30.echo.repeat}
                min={0}
                max={1}
                defaultValue={0.35}
                step={0.01}
                size="sm"
                capColor={mm30.echo.repeat >= 0.85 ? 'red' : 'silver'}
                darkPanel
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) =>
                  patchMm30((prev) => ({ ...prev, echo: { ...prev.echo, repeat: v } }))
                }
              />
              <RotaryKnob
                label="LEVEL"
                value={mm30.echo.level}
                min={0}
                max={1}
                defaultValue={0.5}
                step={0.01}
                size="sm"
                capColor="green"
                darkPanel
                formatValue={(v) => (v * 10).toFixed(1)}
                onChange={(v) =>
                  patchMm30((prev) => ({ ...prev, echo: { ...prev.echo, level: v } }))
                }
              />
            </div>

            <div className="bg-[#0a0c10] border border-[#232937] rounded-[2px] px-2 py-1.5 flex items-center justify-between text-[9px] font-mono tabular-nums">
              <span className="text-[#94a3b8]">
                T = <strong className="text-[#f8fafc]">{bbdReadout.delayMs.toFixed(1)} ms</strong>
              </span>
              <span className="text-[#94a3b8]">
                f<sub>clk</sub> ={' '}
                <strong className="text-[#f8fafc]">{bbdReadout.clockKhz.toFixed(1)} kHz</strong>
              </span>
              {mm30.echo.repeat >= 0.85 && (
                <span className="text-[#f97316] font-bold">AUTO-OSC</span>
              )}
            </div>
          </div>

          {/* 7-Band Stereo Graphic Equalizer */}
          <div
            data-testid="mm30-graphic-eq-section"
            className="bg-[#11141a] border border-[#2a3140] rounded-[3px] p-2 flex flex-col justify-between gap-2"
          >
            <div className="flex items-center justify-between border-b border-[#252c39] pb-1">
              <span className="text-[10px] font-display font-bold text-[#f8fafc] tracking-wider">
                7-BAND STEREO GRAPHIC EQ (±12 dB)
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    patchMm30((prev) => ({
                      ...prev,
                      graphicEqBandsDb: [0, 0, 0, 0, 0, 0, 0],
                    }))
                  }
                  className="px-1.5 py-0.5 text-[8.5px] font-mono bg-[#1f2533] hover:bg-[#2c3448] border border-[#3a4459] rounded-[2px] text-[#cbd5e1] cursor-pointer"
                >
                  FLAT
                </button>
                <button
                  type="button"
                  data-testid="mm30-eq-toggle"
                  onClick={() =>
                    patchMm30((prev) => ({
                      ...prev,
                      graphicEqEnabled: !prev.graphicEqEnabled,
                    }))
                  }
                  className={`px-2 py-0.5 text-[8.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                    mm30.graphicEqEnabled
                      ? 'bg-[#e66a17] text-[#140a03] border-[#fdba74]'
                      : 'bg-[#1e2430] text-[#94a3b8] border-[#333c4e]'
                  }`}
                >
                  {mm30.graphicEqEnabled ? 'EQ ON' : 'BYPASS'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 items-end py-1">
              {MM30_GRAPHIC_EQ_FREQUENCIES_HZ.map((freq, bandIdx) => {
                const dbVal = mm30.graphicEqBandsDb[bandIdx] ?? 0;
                return (
                  <div key={freq} className="flex flex-col items-center gap-1">
                    <span className="text-[8px] font-mono tabular-nums text-[#cbd5e1]">
                      {dbVal > 0 ? `+${dbVal.toFixed(0)}` : dbVal.toFixed(0)}
                    </span>
                    <div className="h-[88px] flex items-center justify-center">
                      <input
                        type="range"
                        aria-label={`Graphic EQ ${GRAPHIC_EQ_LABELS[bandIdx]} Hz`}
                        min={-12}
                        max={12}
                        step={1}
                        value={dbVal}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          patchMm30((prev) => {
                            const nextBands = [...prev.graphicEqBandsDb] as Mm30SessionState['graphicEqBandsDb'];
                            nextBands[bandIdx] = v;
                            return { ...prev, graphicEqBandsDb: nextBands };
                          });
                        }}
                        className="w-[76px] -rotate-90 accent-[#e66a17] cursor-pointer"
                      />
                    </div>
                    <span className="text-[8.5px] font-mono font-semibold text-[#94a3b8]">
                      {GRAPHIC_EQ_LABELS[bandIdx]}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Master & Independent Outputs */}
          <div className="bg-[#11141a] border border-[#2a3140] rounded-[3px] p-2 flex flex-col justify-between gap-2">
            <div className="border-b border-[#252c39] pb-1 flex items-center justify-between">
              <span className="text-[10px] font-display font-bold text-[#f8fafc] tracking-wider">
                MASTER
              </span>
              <span className="text-[8.5px] font-mono text-[#94a3b8]">STEREO OUT</span>
            </div>

            <div className="flex items-start justify-around gap-1.5">
              <MasterOutputLedMeter
                initialMeters={telemetry.masterMeters}
                initialPreFaderMeters={telemetry.masterPreFaderMeters}
                subscribeLiveTelemetry={subscribeLiveTelemetry}
                darkPanel
              />
              <LinearFader
                label="MASTER"
                value={mm30.masterFader}
                defaultValue={0.75}
                variant="master"
                compact
                onChange={(v) => patchMm30((prev) => ({ ...prev, masterFader: v }))}
              />
            </div>

            <div className="flex items-center justify-around pt-1 border-t border-[#232937]">
              <RotaryKnob
                label="AUX IN"
                value={mm30.auxInLevel}
                min={0}
                max={1}
                defaultValue={0.75}
                step={0.01}
                size="xs"
                capColor="blue"
                darkPanel
                formatValue={(v) => (v * 10).toFixed(1)}
                onChange={(v) => patchMm30((prev) => ({ ...prev, auxInLevel: v }))}
              />
              <RotaryKnob
                label="PHONES"
                value={mm30.phonesLevel}
                min={0}
                max={1}
                defaultValue={0.7}
                step={0.01}
                size="xs"
                capColor="silver"
                darkPanel
                formatValue={(v) => (v * 10).toFixed(1)}
                onChange={(v) => {
                  patchMm30((prev) => ({ ...prev, phonesLevel: v }));
                  onSetPhonesLevel(v);
                }}
              />
            </div>
          </div>
        </div>

        {/* ═══ EXTENSIONES CREATIVAS C.A.S.E.: MASTER FX A/B ESTÉREO + INSERT MASTER L/R (M1–M3) ═══ */}
        <div
          data-testid="yamaha-creative-master-fx-strip"
          className="px-2.5 pb-2.5 pt-0 grid grid-cols-1 lg:grid-cols-[1fr_1fr_1.45fr] gap-2"
        >
          {(
            [
              {
                busId: 'fx-bus-1' as const,
                retId: 'return-1' as const,
                title: 'FX A (ESTÉREO)',
                testKey: 'fxa',
                slots: masterFxASlots ?? [],
                chainBypassed: masterFxABusChainBypassed,
                ret: masterFxAReturn,
              },
              {
                busId: 'fx-bus-2' as const,
                retId: 'return-2' as const,
                title: 'FX B (ESTÉREO)',
                testKey: 'fxb',
                slots: masterFxBSlots ?? [],
                chainBypassed: masterFxBBusChainBypassed,
                ret: masterFxBReturn,
              },
            ] as const
          ).map(({ busId, retId, title, testKey, slots, chainBypassed, ret }) => {
            const nonBypassSlots = slots.filter((s) => s.processorType !== 'bypass');
            const activeSlots = chainBypassed ? [] : nonBypassSlots.filter((s) => !s.bypassed);
            const primarySlot = activeSlots[0] ?? nonBypassSlots[0] ?? slots[0] ?? null;
            const isBypassed = activeSlots.length === 0;
            const selectedType = primarySlot?.processorType ?? 'bypass';
            const desc = getProcessorDescriptor(selectedType);
            return (
              <div
                key={busId}
                className={`bg-[#11141a] border border-[#2a3140] rounded-[3px] px-2 py-1.5 flex flex-col gap-1 ${
                  isBypassed ? 'opacity-80' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[8.5px] font-display font-bold text-[#f1f5f9] tracking-wider">
                    {title}
                  </span>
                  <div className="flex items-center gap-1">
                    {onEditMasterFx && primarySlot && primarySlot.processorType !== 'bypass' && (
                      <button
                        type="button"
                        data-testid={`master-${testKey}-edit-btn`}
                        onClick={() => onEditMasterFx(busId)}
                        title={`Editar ${desc.name} (${title})`}
                        className="px-1.5 py-0 text-[7px] font-mono font-bold bg-[#1f2636] hover:bg-[#2c364d] text-[#e2e8f0] border border-[#3e4a63] rounded-[2px] cursor-pointer"
                      >
                        Editar
                      </button>
                    )}
                    {onToggleMasterFxBypass &&
                      primarySlot &&
                      primarySlot.processorType !== 'bypass' && (
                        <button
                          type="button"
                          data-testid={`master-${testKey}-bypass-btn`}
                          aria-pressed={!isBypassed}
                          onClick={() => onToggleMasterFxBypass(busId)}
                          className={`px-1.5 py-0 text-[7px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                            isBypassed
                              ? 'bg-[#1a1f2b] text-[#94a3b8] border-[#334155]'
                              : 'bg-[#16a34a] text-white border-[#4ade80]'
                          }`}
                        >
                          {isBypassed ? 'BYP' : 'ON'}
                        </button>
                      )}
                  </div>
                </div>

                <select
                  aria-label={`Efecto estéreo Master ${testKey === 'fxa' ? 'FX A' : 'FX B'}`}
                  data-testid={`master-${testKey}-select`}
                  data-bypass={isBypassed ? 'true' : 'false'}
                  value={selectedType}
                  disabled={!onChangeMasterFxProcessor}
                  onChange={(e) =>
                    onChangeMasterFxProcessor?.(
                      busId,
                      e.target.value as UniversalProcessorType
                    )
                  }
                  className="w-full bg-[#0b0e14] text-[#e2e8f0] border border-[#323b4d] rounded-[2px] px-1.5 py-0.5 text-[8px] font-mono cursor-pointer"
                >
                  <option value="bypass">Sin efecto (Bypass)</option>
                  {stereoSendGroups.map((group) => (
                    <optgroup key={group.key} label={group.label}>
                      {group.items.map((item) => (
                        <option key={item.type} value={item.type}>
                          {item.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>

                {ret && onUpdateMasterFxReturn && (
                  <div className="flex items-center gap-1.5 text-[8px] font-mono">
                    <span className="text-[#94a3b8] shrink-0">RTN</span>
                    <input
                      type="range"
                      aria-label={`Retorno estéreo Master ${testKey === 'fxa' ? 'FX A' : 'FX B'}`}
                      data-testid={`master-${testKey}-return-slider`}
                      min={0}
                      max={1.4}
                      step={0.02}
                      value={ret.volume}
                      onChange={(e) =>
                        onUpdateMasterFxReturn(retId, { volume: Number(e.target.value) })
                      }
                      className="flex-1 min-w-0 accent-[#e66a17] cursor-pointer"
                    />
                    <span className="text-[#fb923c] font-bold tabular-nums w-8 text-right shrink-0">
                      {Math.round(ret.volume * 100)}%
                    </span>
                    <button
                      type="button"
                      data-testid={`master-${testKey}-return-mute`}
                      aria-pressed={ret.mute}
                      onClick={() => onUpdateMasterFxReturn(retId, { mute: !ret.mute })}
                      className={`px-1.5 py-0 text-[7px] font-mono font-bold border rounded-[2px] cursor-pointer shrink-0 ${
                        ret.mute
                          ? 'bg-[#dc2626] text-white border-[#f87171]'
                          : 'bg-[#1a1f2b] text-[#cbd5e1] border-[#334155]'
                      }`}
                    >
                      M
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {/* INSERT MASTER L/R (3 SLOTS ESTÉREO / MASTERING) */}
          <div className="bg-[#11141a] border border-[#2a3140] rounded-[3px] px-2 py-1.5 flex flex-col gap-1">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[8.5px] font-display font-bold text-[#f1f5f9] tracking-wider">
                INSERT MASTER L/R (ESTÉREO / MASTERING)
              </span>
              {onToggleMasterChainBypass && (
                <button
                  type="button"
                  data-testid="master-chain-bypass-btn"
                  aria-pressed={!masterInsertChainBypassed}
                  onClick={onToggleMasterChainBypass}
                  className={`px-1.5 py-0 text-[7px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                    masterInsertChainBypassed
                      ? 'bg-[#1a1f2b] text-[#94a3b8] border-[#334155]'
                      : 'bg-[#16a34a] text-white border-[#4ade80]'
                  }`}
                >
                  {masterInsertChainBypassed ? 'CADENA BYP' : 'CADENA ON'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1">
              {(
                masterInsertSlots && masterInsertSlots.length > 0
                  ? masterInsertSlots.slice(0, 3)
                  : ([0, 1, 2] as const).map((i) => ({
                      id: `slot-master-insert-${i + 1}`,
                      label: `Master Slot ${i + 1}`,
                      processorType: 'bypass' as UniversalProcessorType,
                      bypassed: false,
                      params: {},
                    }))
              ).map((slot, idx) => {
                const hasProc = slot.processorType !== 'bypass';
                const isBypassed = !hasProc || slot.bypassed || masterInsertChainBypassed;
                const desc = getProcessorDescriptor(slot.processorType);
                return (
                  <div
                    key={slot.id}
                    data-testid={`master-slot-${idx}`}
                    className={`bg-[#0a0c10] border border-[#252c3a] rounded-[2px] px-1.5 py-1 flex flex-col gap-0.5 ${
                      isBypassed ? 'opacity-75' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[7px] font-mono font-bold text-[#94a3b8]">
                        M{idx + 1}
                      </span>
                      <div className="flex items-center gap-0.5">
                        {hasProc && onEditMasterInsertSlot && (
                          <button
                            type="button"
                            data-testid={`master-slot-${idx}-edit-btn`}
                            onClick={() => onEditMasterInsertSlot(slot.id, idx)}
                            title={`Editar ${desc.name} (Master Slot ${idx + 1})`}
                            className="px-1 py-0 text-[6.5px] font-mono font-bold bg-[#1f2636] hover:bg-[#2c364d] text-[#e2e8f0] border border-[#3e4a63] rounded-[2px] cursor-pointer"
                          >
                            Ed.
                          </button>
                        )}
                        {hasProc && onToggleMasterInsertBypass && (
                          <button
                            type="button"
                            data-testid={`master-slot-${idx}-bypass-btn`}
                            aria-pressed={!isBypassed}
                            onClick={() => onToggleMasterInsertBypass(slot.id)}
                            className={`px-1 py-0 text-[6.5px] font-mono font-bold border rounded-[2px] cursor-pointer ${
                              isBypassed
                                ? 'bg-[#1a1f2b] text-[#94a3b8] border-[#334155]'
                                : 'bg-[#16a34a] text-white border-[#4ade80]'
                            }`}
                          >
                            {isBypassed ? 'BYP' : 'ON'}
                          </button>
                        )}
                      </div>
                    </div>
                    <select
                      aria-label={`Slot Master ${idx + 1} Estéreo y Mastering`}
                      data-testid={`master-slot-${idx}-select`}
                      data-bypass={isBypassed ? 'true' : 'false'}
                      value={slot.processorType}
                      disabled={!onSelectMasterInsertProcessor}
                      onChange={(e) =>
                        onSelectMasterInsertProcessor?.(
                          slot.id,
                          e.target.value as UniversalProcessorType
                        )
                      }
                      className="w-full bg-[#101319] text-[#e2e8f0] border border-[#323b4d] rounded-[2px] px-1 py-0 text-[7.5px] font-mono cursor-pointer"
                    >
                      <option value="bypass">Sin efecto (Bypass)</option>
                      {masteringGroups.map((group) => (
                        <optgroup key={group.key} label={group.label}>
                          {group.items.map((item) => (
                            <option key={item.type} value={item.type}>
                              {item.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
