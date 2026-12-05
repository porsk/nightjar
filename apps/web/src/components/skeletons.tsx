import { Bar, TextLines } from './loading.tsx'

/** A card with its meta line, two text lines. Same box as an entry card. */
function CardShape() {
  return (
    <div className="card">
      <Bar width="34%" />
      <Bar width="92%" className="skline" />
      <Bar width="64%" className="skline" />
    </div>
  )
}

/** A row of the list beside the reading pane. */
function RowShape() {
  return (
    <div className="row">
      <Bar width="30%" />
      <Bar width="88%" className="skline" />
    </div>
  )
}

export function CardsSkeleton({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <CardShape key={index} />
      ))}
    </>
  )
}

/** The timeline while it loads: a day line, entries, another day line, entries. */
export function TimelineSkeleton({ variant }: { variant: 'card' | 'row' }) {
  const Shape = variant === 'row' ? RowShape : CardShape
  const counts = variant === 'row' ? [3, 2] : [2, 2]
  return (
    <>
      {counts.map((count, day) => (
        <div key={day}>
          <Bar className="skday" />
          {Array.from({ length: count }, (_, index) => (
            <Shape key={index} />
          ))}
        </div>
      ))}
    </>
  )
}

/** The body of an entry page: journal line, date, mood chip, text, and a recording card with an empty player. */
export function EntrySkeleton() {
  return (
    <>
      <Bar width="26%" height={16} />
      <Bar width="62%" height={30} className="skdate" />
      <Bar width={132} height={40} className="skpill" />
      <div className="sktext">
        <TextLines count={4} />
      </div>
      <div className="rcard">
        <div className="player">
          <Bar className="skplay" />
          <Bar className="sktrack" height={6} />
          <span className="time" aria-hidden="true">
            –:–– / –:––
          </span>
        </div>
        <div className="sktext">
          <TextLines count={4} />
        </div>
      </div>
    </>
  )
}

/** The paper of the writer: a date chip and lines of text. */
export function WriterSkeleton() {
  return (
    <>
      <Bar width={150} height={40} className="skpill" />
      <div className="skpaper">
        <TextLines count={6} />
      </div>
    </>
  )
}

/** Rows of a settings list. */
export function RowsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="skrow">
          <Bar width={40} height={40} className="skplay" />
          <div className="skcol">
            <Bar width="46%" />
            <Bar width="28%" className="skline" />
          </div>
        </div>
      ))}
    </>
  )
}
