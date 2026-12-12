import type { PricePoint } from '../shared/market.js'
import { localMoney } from '../shared/currency.js'

interface PriceChartProps {
  points: PricePoint[]
  amount: number
  currency?: string
  usdRate?: number | null
}

export function PriceChart({ points, amount, currency = 'USD', usdRate = 1 }: PriceChartProps) {
  const width = 640
  const height = 220
  const pad = 24
  if (points.length === 0) {
    return <div className="chart-empty">Price history is loading.</div>
  }
  const values = points.map((point) => point.price * amount)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = Math.max(max - min, Math.max(max, 1) * 0.01)
  const minTime = points[0].timestamp
  const timeSpan = Math.max(points[points.length - 1].timestamp - minTime, 1)
  const coordinates = points.map((point, index) => {
    const x = pad + ((point.timestamp - minTime) / timeSpan) * (width - pad * 2)
    const y = height - pad - ((point.price * amount - min) / span) * (height - pad * 2)
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  const first = values[0]
  const last = values[values.length - 1]
  const rawChange = first === 0 ? 0 : ((last - first) / first) * 100
  const change = Math.abs(rawChange) < 0.005 ? 0 : rawChange

  return (
    <div className="chart-wrap">
      <div className="chart-heading">
        <span>Since this gift was sent</span>
        <strong className={change >= 0 ? 'positive' : 'negative'}>{change >= 0 ? '+' : ''}{change.toFixed(2)}%</strong>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Gift value since it was sent">
        <defs>
          <linearGradient id="giftLine" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor="#39d98a" />
            <stop offset="100%" stopColor="#ffd166" />
          </linearGradient>
          <linearGradient id="giftFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#39d98a" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#39d98a" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${coordinates} L${width - pad},${height - pad} L${pad},${height - pad} Z`} fill="url(#giftFill)" stroke="none" />
        <path d={coordinates} fill="none" stroke="url(#giftLine)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="chart-labels">
        <span>{localMoney(first, currency, usdRate) ?? `$${first.toFixed(2)}`}</span>
        <span>{localMoney(last, currency, usdRate) ?? `$${last.toFixed(2)}`} now</span>
      </div>
    </div>
  )
}
