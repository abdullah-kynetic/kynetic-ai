import { SAMPLE_IMAGE_LABEL } from '@/server/demo-generator/constants';

// Photo-style sample room images for the Room Remodel Preview Site. They are drawn with lighting,
// soft shadows and texture, are clearly different before and after, and are always labeled
// "Sample image". The business's own project photos replace them when they are supplied.

type Props = { room: 'kitchen' | 'bathroom'; variant: 'before' | 'after'; alt: string };

const PALETTE = {
  kitchen: {
    before: {
      wall: '#d9c7a3',
      wall2: '#bfa77c',
      cab: '#a9783f',
      cab2: '#7e5428',
      counter: '#cdbf9c',
      floor: '#7a6a55',
      floor2: '#4f4437',
      accent: '#8a6a3a'
    },
    after: {
      wall: '#eef0f1',
      wall2: '#cfd5d9',
      cab: '#f4f5f4',
      cab2: '#d6dadb',
      counter: '#fbfbfa',
      floor: '#c9a67a',
      floor2: '#a88457',
      accent: '#1f3347'
    }
  },
  bathroom: {
    before: {
      wall: '#cfd8c2',
      wall2: '#a9b79a',
      cab: '#9b7248',
      cab2: '#6f4d2b',
      counter: '#d8d2c0',
      floor: '#8b8576',
      floor2: '#5d584d',
      accent: '#7d8a6c'
    },
    after: {
      wall: '#f1f3f2',
      wall2: '#cfd8d9',
      cab: '#e9ecec',
      cab2: '#c5cccd',
      counter: '#ffffff',
      floor: '#8e979a',
      floor2: '#667074',
      accent: '#111418'
    }
  }
} as const;

export function RoomImage({ room, variant, alt }: Props) {
  const c = PALETTE[room][variant];
  const id = `${room}-${variant}`;
  const after = variant === 'after';
  return (
    <figure className='relative m-0 overflow-hidden rounded-lg border border-black/10'>
      <svg viewBox='0 0 640 400' role='img' aria-label={alt} className='block h-auto w-full'>
        <defs>
          <linearGradient id={`wall-${id}`} x1='0' y1='0' x2='1' y2='1'>
            <stop offset='0' stopColor={c.wall} />
            <stop offset='1' stopColor={c.wall2} />
          </linearGradient>
          <linearGradient id={`floor-${id}`} x1='0' y1='0' x2='0' y2='1'>
            <stop offset='0' stopColor={c.floor} />
            <stop offset='1' stopColor={c.floor2} />
          </linearGradient>
          <linearGradient id={`cab-${id}`} x1='0' y1='0' x2='0' y2='1'>
            <stop offset='0' stopColor={c.cab} />
            <stop offset='1' stopColor={c.cab2} />
          </linearGradient>
          <radialGradient id={`light-${id}`} cx='0.78' cy='0.18' r='0.7'>
            <stop offset='0' stopColor='#fff8e6' stopOpacity={after ? '0.85' : '0.45'} />
            <stop offset='1' stopColor='#fff8e6' stopOpacity='0' />
          </radialGradient>
          <linearGradient id={`shade-${id}`} x1='0' y1='0' x2='0' y2='1'>
            <stop offset='0' stopColor='#000' stopOpacity='0' />
            <stop offset='1' stopColor='#000' stopOpacity='0.28' />
          </linearGradient>
          <filter id={`grain-${id}`} x='0' y='0' width='100%' height='100%'>
            <feTurbulence
              type='fractalNoise'
              baseFrequency='0.9'
              numOctaves='2'
              seed={after ? 4 : 9}
              result='n'
            />
            <feColorMatrix type='matrix' values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.09 0' />
            <feComposite in2='SourceGraphic' operator='in' />
          </filter>
          <filter id={`blur-${id}`}>
            <feGaussianBlur stdDeviation='6' />
          </filter>
        </defs>
        <rect width='640' height='400' fill={`url(#wall-${id})`} />
        {/* floor in perspective */}
        <polygon points='0,300 640,300 700,400 -60,400' fill={`url(#floor-${id})`} />
        {Array.from({ length: 9 }, (_, i) => (
          <line
            key={i}
            x1={i * 80 - 40}
            y1='300'
            x2={i * 100 - 120}
            y2='400'
            stroke='#000'
            strokeOpacity={after ? 0.08 : 0.18}
            strokeWidth='1.5'
          />
        ))}
        {/* window */}
        <rect
          x='470'
          y='60'
          width='120'
          height='140'
          rx='3'
          fill={after ? '#dff0ff' : '#c9d6df'}
          stroke={after ? '#f4f4f2' : '#8a7a5a'}
          strokeWidth='6'
        />
        <line
          x1='530'
          y1='60'
          x2='530'
          y2='200'
          stroke={after ? '#f4f4f2' : '#8a7a5a'}
          strokeWidth='4'
        />
        {room === 'kitchen' ? (
          <>
            {/* upper cabinets */}
            {[40, 150, 260, 370].map((x) => (
              <g key={x}>
                <rect
                  x={x}
                  y='50'
                  width='104'
                  height='110'
                  rx={after ? 3 : 1}
                  fill={`url(#cab-${id})`}
                  stroke='#000'
                  strokeOpacity='0.25'
                />
                {after ? (
                  <rect
                    x={x + 10}
                    y='60'
                    width='84'
                    height='90'
                    rx='2'
                    fill='none'
                    stroke='#000'
                    strokeOpacity='0.13'
                  />
                ) : (
                  <rect
                    x={x + 8}
                    y='58'
                    width='88'
                    height='94'
                    fill='none'
                    stroke='#000'
                    strokeOpacity='0.3'
                  />
                )}
                <rect
                  x={x + 92}
                  y='128'
                  width={after ? 2 : 5}
                  height='22'
                  fill={after ? '#1b1d1f' : '#3b2a14'}
                />
              </g>
            ))}
            {/* backsplash */}
            <rect x='30' y='160' width='440' height='60' fill={after ? '#f0f2f3' : '#d6c9a8'} />
            {after &&
              Array.from({ length: 11 }, (_, i) => (
                <line
                  key={i}
                  x1={30 + i * 40}
                  y1='160'
                  x2={30 + i * 40}
                  y2='220'
                  stroke='#000'
                  strokeOpacity='0.07'
                />
              ))}
            {/* base cabinets and counter */}
            <rect
              x='30'
              y='220'
              width='440'
              height='14'
              fill={c.counter}
              stroke='#000'
              strokeOpacity='0.2'
            />
            {[30, 140, 250, 360].map((x) => (
              <g key={x}>
                <rect
                  x={x}
                  y='234'
                  width='110'
                  height='96'
                  fill={`url(#cab-${id})`}
                  stroke='#000'
                  strokeOpacity='0.28'
                />
                <rect
                  x={x + 10}
                  y='244'
                  width='90'
                  height='76'
                  fill='none'
                  stroke='#000'
                  strokeOpacity={after ? 0.12 : 0.3}
                />
                <rect
                  x={x + 48}
                  y='246'
                  width={after ? 14 : 8}
                  height='3'
                  fill={after ? '#1b1d1f' : '#3b2a14'}
                />
              </g>
            ))}
            {/* island, only after */}
            {after ? (
              <g>
                <rect
                  x='120'
                  y='296'
                  width='400'
                  height='14'
                  rx='2'
                  fill='#fbfbfa'
                  stroke='#000'
                  strokeOpacity='0.18'
                />
                <rect x='128' y='310' width='384' height='72' fill={c.accent} />
                <rect x='128' y='310' width='384' height='72' fill={`url(#shade-${id})`} />
                {[210, 320, 430].map((x) => (
                  <rect key={x} x={x - 14} y='258' width='28' height='38' rx='14' fill='#1b1d1f' />
                ))}
                {[200, 320, 440].map((x) => (
                  <g key={x}>
                    <line x1={x} y1='0' x2={x} y2='38' stroke='#1b1d1f' strokeWidth='2' />
                    <path d={`M${x - 20},58 Q${x},30 ${x + 20},58 Z`} fill='#1b1d1f' />
                    <ellipse cx={x} cy='62' rx='24' ry='6' fill='#fff2c9' opacity='0.8' />
                  </g>
                ))}
              </g>
            ) : (
              <g>
                <rect x='60' y='60' width='60' height='10' fill='#6b5a38' opacity='0.5' />
                <ellipse cx='320' cy='20' rx='60' ry='10' fill='#e6d6a8' opacity='0.8' />
              </g>
            )}
          </>
        ) : (
          <>
            {/* vanity */}
            <rect
              x='60'
              y='210'
              width='250'
              height='120'
              fill={`url(#cab-${id})`}
              stroke='#000'
              strokeOpacity='0.28'
              rx={after ? 4 : 1}
            />
            <rect
              x='50'
              y='196'
              width='270'
              height='18'
              fill={c.counter}
              stroke='#000'
              strokeOpacity='0.2'
            />
            <ellipse
              cx='185'
              cy='200'
              rx='52'
              ry='9'
              fill={after ? '#ffffff' : '#e9e6da'}
              stroke='#000'
              strokeOpacity='0.2'
            />
            <rect
              x={after ? 181 : 179}
              y='160'
              width={after ? 6 : 12}
              height='36'
              fill={after ? '#111418' : '#c4b79a'}
            />
            {/* mirror */}
            <rect
              x='95'
              y='40'
              width='180'
              height='120'
              rx={after ? 60 : 3}
              fill='#e8f0f5'
              stroke={after ? '#111418' : '#8a6a3a'}
              strokeWidth={after ? 5 : 9}
            />
            <rect
              x='95'
              y='40'
              width='180'
              height='120'
              rx={after ? 60 : 3}
              fill={`url(#light-${id})`}
            />
            {/* shower or tub */}
            {after ? (
              <g>
                <rect
                  x='380'
                  y='80'
                  width='170'
                  height='250'
                  fill='#dfe9ec'
                  opacity='0.55'
                  stroke='#111418'
                  strokeWidth='4'
                />
                {Array.from({ length: 6 }, (_, r) =>
                  Array.from({ length: 4 }, (_, k) => (
                    <rect
                      key={`${r}-${k}`}
                      x={384 + k * 42}
                      y={86 + r * 40}
                      width='38'
                      height='36'
                      fill='#f3f6f6'
                      stroke='#000'
                      strokeOpacity='0.07'
                    />
                  ))
                )}
                <circle cx='470' cy='120' r='14' fill='#111418' />
              </g>
            ) : (
              <g>
                <rect
                  x='380'
                  y='230'
                  width='220'
                  height='100'
                  rx='14'
                  fill='#e8e2cf'
                  stroke='#000'
                  strokeOpacity='0.22'
                />
                <rect
                  x='380'
                  y='90'
                  width='220'
                  height='140'
                  fill='#b9c4a5'
                  stroke='#000'
                  strokeOpacity='0.18'
                />
                <rect x='388' y='96' width='204' height='6' fill='#7d8a6c' opacity='0.6' />
              </g>
            )}
          </>
        )}
        <rect width='640' height='400' fill={`url(#light-${id})`} />
        <rect width='640' height='400' fill={`url(#shade-${id})`} />
        <rect width='640' height='400' fill='#000' filter={`url(#grain-${id})`} />
      </svg>
      <figcaption className='absolute bottom-2 left-2 rounded bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white'>
        {SAMPLE_IMAGE_LABEL}
      </figcaption>
    </figure>
  );
}
