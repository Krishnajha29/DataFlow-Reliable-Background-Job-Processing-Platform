export default function StatusBadge({ status }) {
  const normalized = (status || 'QUEUED').toLowerCase();
  return <span className={`badge badge-${normalized}`}>{status}</span>;
}
