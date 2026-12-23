import React from 'react';
import { Volume2, VolumeX, Wifi } from 'lucide-react';
import { Chip } from '@/components/base/badges/chip';
import { cx } from '@/utils/cx';

interface LatencyTelemetryProps {
  wsDelta: boolean;
  wsBybit: boolean;
  latencyMs: number | null;
  lastUpdate: string;
  soundOn: boolean;
  onToggleSound: () => void;
}

/**
 * ObsidianUI-inspired 5-bar telemetry gauge + BoardUI Chip status pills.
 */
export const LatencyTelemetry: React.FC<LatencyTelemetryProps> = ({
  wsDelta,
  wsBybit,
  latencyMs,
  lastUpdate,
  soundOn,
  onToggleSound,
}) => {
  const dual = wsDelta && wsBybit;
  const activeBars = dual
    ? latencyMs !== null && latencyMs < 350 ? 5 : 4
    : wsDelta || wsBybit ? 3 : 2;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-2 rounded-full border border-border-button-default bg-background-secondary-default px-3 py-1">
        <Wifi className={cx('h-3.5 w-3.5', dual ? 'text-status-lime-text' : 'text-status-yellow-text')} />
        <span className="text-caption-1-semibold font-mono-tabular text-text-primary">
          {dual ? 'WS: Dual Live' : wsDelta ? 'WS: Delta Only' : wsBybit ? 'WS: Bybit Only' : 'WS: REST Sync'}
        </span>
        {/* Obsidian-style live signal bars */}
        <div className="flex items-end gap-0.5 h-3" title={`Measured fetch latency: ${latencyMs ?? '--'}ms`}>
          {[1, 2, 3, 4, 5].map((bar) => (
            <span
              key={bar}
              className={cx(
                'w-1 rounded-xs transition-all duration-200',
                bar <= activeBars
                  ? dual ? 'bg-status-lime-text' : 'bg-status-yellow-text'
                  : 'bg-background-tertiary-default',
              )}
              style={{ height: `${bar * 2 + 2}px` }}
            />
          ))}
        </div>
        <span className="text-caption-2-medium font-mono-tabular text-text-tertiary">
          {latencyMs !== null ? `${latencyMs}ms` : '--ms'}
        </span>
      </div>

      <Chip variant="caption" color="soft" className="font-mono-tabular">
        {lastUpdate}
      </Chip>

      <button
        type="button"
        onClick={onToggleSound}
        className="inline-flex items-center gap-1 rounded-full border border-border-button-default bg-background-secondary-default px-2.5 py-1 text-caption-1-medium text-text-secondary hover:bg-background-secondary-hover cursor-pointer"
        title="Bencho Web Audio tactile feedback"
      >
        {soundOn ? <Volume2 className="h-3.5 w-3.5 text-status-lime-text" /> : <VolumeX className="h-3.5 w-3.5 text-text-tertiary" />}
        <span>{soundOn ? 'SFX' : 'Muted'}</span>
      </button>
    </div>
  );
};
