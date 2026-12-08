export function MetricValueFallback({
  compact = false,
  label = 'Unavailable',
  loading,
}: {
  compact?: boolean
  label?: string
  loading: boolean
}) {
  if (!loading) {
    return <span className="text-xs font-medium text-[#718096]">{label}</span>
  }

  return (
    <span
      aria-label="Loading metric"
      className={`metric-skeleton ${compact ? 'metric-skeleton--compact' : ''}`}
      role="status"
    >
      <span className="sr-only">Loading metric</span>
    </span>
  )
}
