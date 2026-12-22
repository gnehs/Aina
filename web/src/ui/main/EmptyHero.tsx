export function EmptyHero({ title, body }: { title: string; body: string }) {
  return (
    <div className="page">
      <div className="empty-hero">
        <h1>{title}</h1>
        <p>{body}</p>
      </div>
    </div>
  )
}
