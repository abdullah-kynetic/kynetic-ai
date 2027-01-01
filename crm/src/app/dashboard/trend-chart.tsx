// A two line daily chart drawn on the server: no chart library and no JavaScript on the phone. The
// exact numbers are in the table beside it, so the drawing is a picture with a text alternative.
type Day = { day: string; leads: number; estimatesBooked: number };

const WIDTH = 1000;
const HEIGHT = 240;

export function TrendChart({ days, label }: { days: Day[]; label: string }) {
  // An even top value, so the middle gridline is a whole number.
  const top = Math.max(2, ...days.flatMap((d) => [d.leads, d.estimatesBooked]));
  const max = top + (top % 2);
  const x = (i: number) => (days.length === 1 ? WIDTH / 2 : (i / (days.length - 1)) * WIDTH);
  const y = (value: number) => HEIGHT - (value / max) * HEIGHT;
  const line = (value: (d: Day) => number) =>
    days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(value(d)).toFixed(1)}`).join('') +
    // One day has no line to draw, so it is a dot (a zero length segment with round caps).
    (days.length === 1 ? 'h0' : '');
  const dates = [...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])];
  const step = WIDTH / Math.max(1, days.length - 1);
  return (
    <div role='img' aria-label={label} className='mt-3 flex h-64 gap-2 text-xs'>
      <div className='text-muted-foreground flex flex-col justify-between pb-5 text-right tabular-nums'>
        <span>{max}</span>
        <span>{max / 2}</span>
        <span>0</span>
      </div>
      <div className='flex min-w-0 flex-1 flex-col'>
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio='none'
          className='min-h-0 w-full flex-1 overflow-visible py-1'
          aria-hidden='true'
          focusable='false'
        >
          {[0, HEIGHT / 2, HEIGHT].map((at) => (
            <line
              key={at}
              x1={0}
              x2={WIDTH}
              y1={at}
              y2={at}
              className='stroke-border'
              vectorEffect='non-scaling-stroke'
            />
          ))}
          <path
            d={line((d) => d.leads)}
            className='stroke-chart-1 fill-none'
            strokeWidth={2}
            strokeLinecap='round'
            vectorEffect='non-scaling-stroke'
          />
          <path
            d={line((d) => d.estimatesBooked)}
            className='stroke-muted-foreground fill-none'
            strokeWidth={2}
            strokeDasharray='5 3'
            strokeLinecap='round'
            vectorEffect='non-scaling-stroke'
          />
          {days.map((d, i) => (
            <rect
              key={d.day}
              x={x(i) - step / 2}
              y={0}
              width={step}
              height={HEIGHT}
              fill='transparent'
            >
              <title>{`${d.day}: ${d.leads} leads, ${d.estimatesBooked} booked`}</title>
            </rect>
          ))}
        </svg>
        <div className='text-muted-foreground flex h-5 items-end justify-between tabular-nums'>
          {dates.map((i) => (
            <span key={i}>{days[i]!.day.slice(5)}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
