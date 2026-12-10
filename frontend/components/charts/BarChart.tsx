export function BarChart({ data, label }: { data: { name: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div role="img" aria-label={label} style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 160 }}>
      {data.map((d, i) => (
        <div
          key={i}
          title={`${d.name}: ${d.value.toLocaleString()}`}
          style={{ flex: 1, maxWidth: 40, height: `${(d.value / max) * 100}%`, minHeight: 2, background: "currentColor", opacity: 0.7 }}
        />
      ))}
    </div>
  );
}
