import { TrendChart } from './trend-chart';

type Day = { day: string; leads: number; estimatesBooked: number };

export function DailyTrend({
  days,
  name = 'Daily leads and bookings'
}: {
  days: Day[];
  name?: string;
}) {
  return (
    <section
      aria-label={name}
      className='bg-card min-w-0 rounded-[var(--radius-card)] border p-4 sm:p-5'
    >
      <h2 className='text-base font-medium'>{name}</h2>
      {!days.length ? (
        <p className='text-muted-foreground mt-3 text-sm'>No activity in this range.</p>
      ) : (
        <>
          <p className='text-muted-foreground mt-2 text-sm'>
            Leads: solid line · Booked: dashed line
          </p>
          <TrendChart days={days} label={`${name} chart`} />
          <details className='mt-2 text-sm'>
            <summary className='flex min-h-11 cursor-pointer items-center'>View daily data</summary>
            <table className='w-full text-left'>
              <caption className='sr-only'>{name} data</caption>
              <thead>
                <tr>
                  <th scope='col'>Date</th>
                  <th scope='col'>Leads</th>
                  <th scope='col'>Booked</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.day}>
                    <th scope='row'>{d.day}</th>
                    <td>{d.leads}</td>
                    <td>{d.estimatesBooked}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </section>
  );
}
