import { QUALITY_SIGNALS, type QualityBreakdown as Breakdown } from "@/lib/quality"

const BASE_POINTS = 2

// Status color is reserved for verification state (design system §11), so the
// bars use neutral ink: this panel explains a score, it does not pass or fail.
export function QualityBreakdown({
  score,
  breakdown,
  className = "",
}: {
  score: number
  breakdown: Breakdown | null
  className?: string
}) {
  return (
    <div className={`overflow-hidden rounded border border-rule bg-surface ${className}`}>
      <div className="flex items-center justify-between gap-3 border-b border-rule bg-sunken px-3 py-2">
        <h3 className="tag text-ink-3">Quality score</h3>
        <p className="mono tabular text-xs text-ink-2">
          <span className="font-medium text-ink">{score.toFixed(2)}</span> / 5.00
        </p>
      </div>

      {breakdown ? (
        <ul className="divide-y divide-rule">
          <li className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="text-ink">Verified original</span>
            <span className="mono tabular text-xs text-ink-2">
              {BASE_POINTS.toFixed(2)} / {BASE_POINTS.toFixed(2)}
            </span>
          </li>
          {QUALITY_SIGNALS.map((signal) => {
            const { earned, max } = breakdown.contributions[signal.key]
            const measured = max > 0

            return (
              <li key={signal.key} className="px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className={measured ? "text-ink" : "text-ink-3"}>{signal.label}</span>
                  <span className="mono tabular text-xs text-ink-2">
                    {measured ? `${earned.toFixed(2)} / ${max.toFixed(2)}` : "n/a"}
                  </span>
                </div>
                {measured ? (
                  <div
                    role="meter"
                    aria-label={signal.label}
                    aria-valuemin={0}
                    aria-valuemax={max}
                    aria-valuenow={earned}
                    className="mt-1.5 h-1 overflow-hidden rounded-full bg-sunken"
                  >
                    <div className="h-full rounded-full bg-ink-3" style={{ width: `${(earned / max) * 100}%` }} />
                  </div>
                ) : null}
                <p className="mt-1.5 text-xs leading-5 text-ink-3">
                  {measured || !signal.off ? signal.what : signal.off}
                </p>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="px-3 py-2.5 text-xs leading-5 text-ink-3">
          A detailed breakdown is not available for this asset.
        </p>
      )}
    </div>
  )
}
