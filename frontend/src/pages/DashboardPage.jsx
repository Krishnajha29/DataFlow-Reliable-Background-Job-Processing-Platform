import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../api/client.js';
import StatusBadge from '../components/StatusBadge.jsx';
import UploadModal from '../components/UploadModal.jsx';
import JobDetailPanel from '../components/JobDetailPanel.jsx';

export default function DashboardPage() {
  const [jobs, setJobs] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState(null);

  const loadJobs = async (page = pagination.page) => {
    const params = new URLSearchParams({ page: String(page), limit: '10' });
    if (statusFilter) params.set('status', statusFilter);
    if (priorityFilter) params.set('priority', priorityFilter);

    try {
      const res = await apiRequest(`/jobs?${params.toString()}`);
      setJobs(res.items);
      setPagination(res.pagination);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadJobs(1);
  }, [statusFilter, priorityFilter]);

  const hasActiveJobs = useMemo(
    () => jobs.some((job) => job.status === 'QUEUED' || job.status === 'PROCESSING'),
    [jobs]
  );

  useEffect(() => {
    if (!hasActiveJobs) return undefined;
    const timer = setInterval(() => loadJobs(pagination.page), 3000);
    return () => clearInterval(timer);
  }, [hasActiveJobs, pagination.page, statusFilter, priorityFilter]);

  const metrics = useMemo(() => {
    const active = jobs.filter((j) => j.status === 'QUEUED' || j.status === 'PROCESSING').length;
    const completed = jobs.filter((j) => j.status === 'COMPLETED').length;
    const failedRows = jobs.reduce((sum, j) => sum + (j.failedRecords || 0), 0);
    return { total: pagination.total, active, completed, failedRows };
  }, [jobs, pagination.total]);

  const quickRetry = async (jobId) => {
    try {
      await apiRequest(`/jobs/${jobId}/retry`, { method: 'POST' });
      setBanner('Job re-queued for background processing.');
      loadJobs(pagination.page);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1>Processing Jobs</h1>
          <p>Upload customer CSV files and monitor asynchronous background workers.</p>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={() => loadJobs(pagination.page)}>
            Refresh
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setShowUpload(true)}>
            + Upload CSV
          </button>
        </div>
      </div>

      {banner && (
        <div className="alert alert-success" style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>{banner}</span>
          <button type="button" className="link-btn" onClick={() => setBanner('')}>
            Dismiss
          </button>
        </div>
      )}
      {error && <div className="alert alert-error">{error}</div>}

      <section className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Total Jobs</div>
          <div className="stat-value">{metrics.total}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Queued / Processing</div>
          <div className="stat-value primary">{metrics.active}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Completed (Page)</div>
          <div className="stat-value success">{metrics.completed}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Invalid Rows (Page)</div>
          <div className="stat-value danger">{metrics.failedRows.toLocaleString()}</div>
        </div>
      </section>

      <section className="panel">
        <div className="toolbar">
          <div className="filters">
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All statuses</option>
              <option value="QUEUED">Queued</option>
              <option value="PROCESSING">Processing</option>
              <option value="COMPLETED">Completed</option>
              <option value="FAILED">Failed</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
            <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
              <option value="">All priorities</option>
              <option value="HIGH">High</option>
              <option value="NORMAL">Normal</option>
              <option value="LOW">Low</option>
            </select>
          </div>
          {hasActiveJobs && (
            <span className="file-meta">Auto-refreshing every 3s while jobs are active</span>
          )}
        </div>

        {loading ? (
          <div className="empty-state">Loading jobs...</div>
        ) : jobs.length === 0 ? (
          <div className="empty-state">
            <h3>No jobs found</h3>
            <p>Upload a CSV file containing name, email, and phone columns to get started.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>File</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Progress</th>
                  <th>Valid / Failed</th>
                  <th>Created</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td>
                      <div className="file-cell">{job.originalFileName}</div>
                      <div className="file-meta">{(job.fileSize / 1024).toFixed(1)} KB</div>
                    </td>
                    <td>
                      <StatusBadge status={job.status} />
                    </td>
                    <td>
                      <span className={`priority-tag priority-${job.priority.toLowerCase()}`}>
                        {job.priority}
                      </span>
                    </td>
                    <td>
                      <div className="progress-wrap">
                        <div className="progress-track">
                          <div
                            className={`progress-fill ${job.status.toLowerCase()}`}
                            style={{ width: `${job.progress}%` }}
                          />
                        </div>
                        <span className="progress-text">{job.progress}%</span>
                      </div>
                    </td>
                    <td>
                      <span style={{ color: 'var(--success)', fontWeight: 600 }}>
                        {job.successfulRecords.toLocaleString()}
                      </span>
                      {' / '}
                      <span style={{ color: job.failedRecords > 0 ? 'var(--danger)' : 'var(--text-muted)' }}>
                        {job.failedRecords.toLocaleString()}
                      </span>
                    </td>
                    <td className="file-meta">{new Date(job.createdAt).toLocaleString()}</td>
                    <td>
                      <div className="actions-cell">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setSelectedJobId(job.id)}
                        >
                          Details
                        </button>
                        {['FAILED', 'CANCELLED'].includes(job.status) && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => quickRetry(job.id)}
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pagination.totalPages > 1 && (
          <div className="pagination">
            <span>
              Showing page {pagination.page} of {pagination.totalPages} ({pagination.total} jobs)
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={pagination.page <= 1}
                onClick={() => loadJobs(pagination.page - 1)}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => loadJobs(pagination.page + 1)}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {showUpload && (
        <UploadModal
          onClose={() => setShowUpload(false)}
          onUploaded={(result) => {
            setShowUpload(false);
            setBanner(
              result.deduplicated
                ? 'Duplicate upload detected — returned existing matching job.'
                : 'CSV upload accepted and queued for background processing.'
            );
            loadJobs(1);
          }}
        />
      )}

      {selectedJobId && (
        <JobDetailPanel
          jobId={selectedJobId}
          onClose={() => setSelectedJobId(null)}
          onActionComplete={(msg) => {
            if (msg) setBanner(msg);
            loadJobs(pagination.page);
          }}
        />
      )}
    </>
  );
}
