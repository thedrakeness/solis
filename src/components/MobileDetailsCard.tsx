import { useId, useState } from 'react'
import type { CurrentData, SunTimes, Unit } from '../types'
import { formatClock, formatTemp } from '../lib/utils'

interface Props {
  current: CurrentData
  // Wind/precip follow the scrubbed hour when one is selected
  displayed: CurrentData
  sun: SunTimes
  timeLabel: string
  unit: Unit
}

// Rows shown before "More", so the card leaves room for the next 6 hours below it
const PREVIEW_ROWS = 5

// The first card below the fold: the details the hero leaves out, a few at a time,
// with the rest a tap away
export function MobileDetailsCard({ current, displayed, sun, timeLabel, unit }: Props) {
  const [expanded, setExpanded] = useState(false)
  const moreId = useId()

  // Polar days and nights have no usable pair
  const hasSunTimes = sun.sunset > sun.sunrise

  const rows = [
    {
      label: 'Feels like',
      value: `${formatTemp(current.feelsLike, unit)}°`,
      note: null,
    },
    {
      label: 'Precipitation',
      value: `${displayed.precipProb}%`,
      note: timeLabel,
    },
    {
      label: 'Wind',
      value: `${displayed.windSpeed} mph`,
      note: `${displayed.windSpeed > 18 ? 'Gusty' : 'Light'} · ${current.windDir}`,
    },
    {
      label: 'Humidity',
      value: `${current.humidity}%`,
      note: current.humidity < 40 ? 'Dry' : current.humidity < 60 ? 'Comfortable' : 'Humid',
    },
    {
      label: 'Air quality',
      value: current.aqi != null ? current.aqiLabel : 'N/A',
      note: current.aqi != null ? `${current.aqi} AQI` : 'Unavailable',
    },
    {
      label: 'Sunrise',
      value: hasSunTimes ? formatClock(sun.sunrise) : 'N/A',
      note: null,
    },
    {
      label: 'Sundown',
      value: hasSunTimes ? formatClock(sun.sunset) : 'N/A',
      note: null,
    },
  ]

  const row = (r: typeof rows[number]) => (
    <div key={r.label} className="details-row">
      <dt className="details-label">{r.label}</dt>
      <dd className="details-value">
        {r.note && <span className="details-note">{r.note}</span>}
        {r.value}
      </dd>
    </div>
  )
  const extra = rows.slice(PREVIEW_ROWS)

  return (
    <div className="mob-snap-card-inner panel">
      <div className="mob-card-head">
        <div className="panel-title">Details</div>
        <div className="panel-sub">Right now</div>
      </div>
      <dl className="details-list">
        {rows.slice(0, PREVIEW_ROWS).map(row)}
        {extra.length > 0 && (
          // Opens by easing its height from nothing to its rows
          <div id={moreId} className={`details-more${expanded ? ' open' : ''}`} aria-hidden={!expanded}>
            <div className="details-more-inner">{extra.map(row)}</div>
          </div>
        )}
      </dl>
      {extra.length > 0 && (
        <button
          type="button"
          className="details-toggle"
          aria-expanded={expanded}
          aria-controls={moreId}
          onClick={() => setExpanded(e => !e)}
        >
          {expanded ? 'Less' : 'More'}
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
    </div>
  )
}
