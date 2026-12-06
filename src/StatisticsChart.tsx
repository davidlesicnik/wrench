import { useId, useLayoutEffect, useRef } from 'react'
import { playHaptic, playSelectionTick } from './haptics'

type Series = { kind: 'fuel' | 'other', values: (number | null)[] }

const inset = 8

export function StatisticsChart({ title, labels, series, selected, onSelect, formatAxis, describe, axis, dates, zeroBased = false }: {
  title: string
  labels: string[]
  series: readonly Series[]
  selected: number | null
  onSelect: (index: number) => void
  formatAxis: (value: number) => string
  describe: (index: number) => string
  axis: string
  dates?: number[]
  zeroBased?: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const touchStart = useRef<{ x: number, y: number } | null>(null)
  const last = labels.length - 1
  const current = selected ?? last
  const descriptionId = useId()
  const timeRange = dates ? dates[last] - dates[0] : 0
  const fractionAt = (index: number) => last === 0 ? .5 : dates && timeRange > 0 ? (dates[index] - dates[0]) / timeRange : index / last
  let low = zeroBased ? 0 : Infinity
  let high = zeroBased ? 0 : -Infinity
  for (const line of series) {
    for (const value of line.values) {
      if (value === null) continue
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
  }
  const padding = Math.max(high - low, 0.5) * 0.1
  const top = zeroBased && high > 0 ? high : high + padding
  const bottom = zeroBased ? low : Math.max(0, low - padding)
  const ticks = [top, (top + bottom) / 2, bottom]

  useLayoutEffect(() => {
    const plot = canvas.current!
    const theme = matchMedia('(prefers-color-scheme: dark)')
    function draw() {
      const { width, height } = plot.getBoundingClientRect()
      if (!width || !height) return
      const ratio = devicePixelRatio || 1
      plot.width = Math.round(width * ratio)
      plot.height = Math.round(height * ratio)
      const ctx = plot.getContext('2d')
      if (!ctx) return
      ctx.scale(ratio, ratio)
      const style = getComputedStyle(plot)
      const color = (kind: string) => style.getPropertyValue('--chart-' + kind).trim()
      const x = (index: number) => inset + fractionAt(index) * (width - 2 * inset)
      const y = (value: number) => inset + (top - value) / (top - bottom) * (height - 2 * inset)

      ctx.strokeStyle = color('grid')
      for (const value of [top, (top + bottom) / 2, bottom]) {
        ctx.beginPath()
        ctx.moveTo(inset, y(value))
        ctx.lineTo(width - inset, y(value))
        ctx.stroke()
      }
      if (selected !== null) {
        ctx.strokeStyle = color('guide')
        ctx.beginPath()
        ctx.moveTo(x(selected), inset)
        ctx.lineTo(x(selected), height - inset)
        ctx.stroke()
      }
      ctx.lineWidth = 2
      ctx.lineJoin = 'round'
      for (const { kind, values } of series) {
        ctx.strokeStyle = color(kind)
        ctx.setLineDash(series.length > 1 && kind === 'other' ? [5, 4] : [])
        ctx.beginPath()
        values.forEach((value, index) => {
          if (value === null) return
          if (index === 0 || values[index - 1] === null) ctx.moveTo(x(index), y(value))
          else ctx.lineTo(x(index), y(value))
        })
        ctx.stroke()
      }
      ctx.setLineDash([])
      // Draw markers after both lines so coincident values remain visible.
      series.forEach(({ kind, values }, line) => {
        ctx.strokeStyle = color(kind)
        values.forEach((value, index) => {
          if (value === null || (last > 3 && selected !== index)) return
          ctx.beginPath()
          const radius = selected === index ? 5.5 - line * 2.5 : 2.5
          if (series.length > 1 && kind === 'other') ctx.rect(x(index) - radius, y(value) - radius, radius * 2, radius * 2)
          else ctx.arc(x(index), y(value), radius, 0, Math.PI * 2)
          ctx.stroke()
        })
      })
    }
    const observer = new ResizeObserver(draw)
    observer.observe(plot)
    theme.addEventListener('change', draw)
    draw()
    return () => {
      observer.disconnect()
      theme.removeEventListener('change', draw)
    }
  }, [top, bottom, last, selected, series, dates])

  function selectAt(plot: HTMLCanvasElement, x: number) {
    const rect = plot.getBoundingClientRect()
    const fraction = (x - rect.left - inset) / (rect.width - 2 * inset)
    let first = 0
    let end = last
    while (first < end) {
      const middle = Math.floor((first + end) / 2)
      if (fraction <= (fractionAt(middle) + fractionAt(middle + 1)) / 2) end = middle
      else first = middle + 1
    }
    const index = first
    if (index !== selected) {
      playSelectionTick()
      onSelect(index)
    }
  }

  return <div className="stats-chart">
    <div className="stats-chart-axis" aria-hidden="true">
      {ticks.map((value, index) => <span key={index}>{formatAxis(value)}</span>)}
    </div>
    <div className="stats-chart-plot">
      <p className="visually-hidden" id={descriptionId}>Line chart from {labels[0]} to {labels[last]}. {axis} ranges from {formatAxis(bottom)} to {formatAxis(top)}. Use View data for all values.</p>
      <canvas ref={canvas} tabIndex={0} role="slider" aria-label={title} aria-describedby={descriptionId} aria-valuemin={1}
        aria-valuemax={labels.length} aria-valuenow={current + 1} aria-valuetext={describe(current)}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return
          const { currentTarget: plot, clientX, clientY, pointerId, pointerType } = event
          plot.setPointerCapture(pointerId)
          touchStart.current = pointerType === 'touch' ? { x: clientX, y: clientY } : null
          if (!touchStart.current) selectAt(plot, clientX)
        }}
        onPointerMove={event => {
          const { currentTarget: plot, clientX, clientY, pointerId } = event
          if (!plot.hasPointerCapture(pointerId)) return
          const origin = touchStart.current
          if (origin) {
            // Wait for horizontal intent so vertical scrolling doesn't scrub the chart.
            const across = Math.abs(clientX - origin.x)
            if (across < 4 || across <= Math.abs(clientY - origin.y)) return
            touchStart.current = null
          }
          selectAt(plot, clientX)
        }}
        onPointerUp={event => {
          const { currentTarget: plot, clientX, pointerId } = event
          if (plot.hasPointerCapture(pointerId)) selectAt(plot, clientX)
        }}
        onKeyDown={event => {
          const { key } = event
          let index: number
          if (key === 'ArrowRight' || key === 'ArrowUp') index = current + 1
          else if (key === 'ArrowLeft' || key === 'ArrowDown') index = current - 1
          else if (key === 'Home') index = 0
          else if (key === 'End') index = last
          else if (key === 'Enter' || key === ' ') index = current
          else return
          event.preventDefault()
          const next = Math.max(0, Math.min(last, index))
          if (next !== selected) playHaptic('selection')
          onSelect(next)
        }}/>
      <div className="stats-chart-dates" aria-hidden="true">
        <span>{labels[0]}</span>
        {last > 0 && <span>{labels[last]}</span>}
      </div>
    </div>
  </div>
}
