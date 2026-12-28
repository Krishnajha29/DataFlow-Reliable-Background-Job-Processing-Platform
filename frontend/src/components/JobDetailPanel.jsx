import { useEffect, useState } from 'react';
import { apiRequest, downloadErrorReport } from '../api/client.js';
import StatusBadge from './StatusBadge.jsx';

export default function JobDetailPanel({ jobId, onClose, onActionComplete }) {
  const [job, setJob] = useState(null);
  const [errors, setErrors] = useState({ items: [], pagination: { page: 1, total: 0, totalPages: 1 } });
  const [errorPage, setErrorPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [errText, setErrText] = useState('');

  const loadJobAndErrors = async (pageToLoad = errorPage) => {
    try {
      const [jobRes, errRes] = await Promise.all([
        apiRequest(`/jobs/${jobId}`),
        apiRequest(`/jobs/${jobId}/errors?page=${pageToLoad}&limit=15`),
      ]);
      setJob(jobRes.job);
      setErrors(errRes);
      setErrText('');
    } catch (err) {
      setErrText(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadJobAndErrors(errorPage);
  }, [jobId, errorPage]);

  useEffect(() => {
    if (!job || !['QUEUED', 'PROCESSING'].includes(job.status)) return undefined;
    const timer = setInterval(() => loadJobAndErrors(errorPage), 2500);
    return () => clearInterval(timer);
  }, [job?.status, errorPage]);

  const handleAction = async (action) => {
    setActionBusy(true);
    setErrText('');
    setMessage('');
    try {
      if (action === 'retry') {
        const res = await apiRequest(`/jobs/${jobId}/retry`, { method: 'POST' });
        setJob(res.job);
        setMessage('Job re-queued for processing.');
      } else if (action === 'cancel') {
        const res = await apiRequest(`/jobs/${jobId}/cancel`, { method: 'POST' });
        setJob(res.job);
        setMessage(res.message);
      } else if (action === 'download') {
        await downloadErrorReport(job.id, job.originalFileName);
      } else if (action === 'delete') {
        await apiRequest(`/jobs/${jobId}`, { method: 'DELETE' });
        onActionComplete('Job deleted.');
        onClose();
        return;
      }
      onActionComplete();
    } catch (err) {
      setErrText(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="backdrop drawer-backdrop" role="dialog" aria-modal="true">
      <div className="drawer">
        <div className="modal-header">
          <div>
            <h3>{job ? job.originalFileName : 'Job Details'}</h3>
            <span className="file-meta">{jobId}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="modal-body">
          {loading && <p>Loading job details...</p>}
          {errText && <div className="alert alert-error">{errText}</div>}
          {message && <div className="alert alert-success">{message}</div>}

          {job && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                <StatusBadge status={job.status} />
                <span className={`priority-tag priority-${job.priority.toLowerCase()}`}>
                  Priority: {job.priority}
                </span>
                <span className="file-meta">
                  Attempts: {job.attempts}/{job.maxAttempts}
                </span>
              </div>

              <div className="progress-wrap" style={{ marginBottom: 12 }}>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${job.status.toLowerCase()}`}
                    style={{ width: `${job.progress}%` }}
                  />
                </div>
                <span className="progress-text">{job.progress}%</span>
              </div>

              {job.lastError && (
                <div className="alert alert-error">
                  <strong>Last Error:</strong> {job.lastError}
                </div>
              )}

              <div className="detail-grid">
                <div className="detail-card">
                  <span>Total Rows</span>
                  <strong>{job.totalRecords.toLocaleString()}</strong>
                </div>
                <div className="detail-card">
                  <span>Processed</span>
                  <strong>{job.processedRecords.toLocaleString()}</strong>
                </div>
                <div className="detail-card">
                  <span>Successful</span>
                  <strong style={{ color: 'var(--success)' }}>
                    {job.successfulRecords.toLocaleString()}
                  </strong>
                </div>
                <div className="detail-card">
                  <span>Failed Rows</span>
                  <strong style={{ color: job.failedRecords > 0 ? 'var(--danger)' : undefined }}>
                    {job.failedRecords.toLocaleString()}
                  </strong>
                </div>
                <div className="detail-card">
                  <span>File Size</span>
                  <strong>{(job.fileSize / 1024).toFixed(1)} KB</strong>
                </div>
                <div className="detail-card">
                  <span>Created</span>
                  <strong style={{ fontSize: '0.88rem' }}>
                    {new Date(job.createdAt).toLocaleString()}
                  </strong>
                </div>
              </div>

              <h4 style={{ marginBottom: 10 }}>
                Row Validation Errors ({errors.pagination.total.toLocaleString()})
              </h4>

              {errors.items.length === 0 ? (
                <p className="file-meta">No validation errors recorded for this job.</p>
              ) : (
                <div className="panel">
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Email</th>
                          <th>Error Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {errors.items.map((item) => (
                          <tr key={item.id}>
                            <td>{item.rowNumber}</td>
                            <td>{item.originalData?.email || '—'}</td>
                            <td className="error-cell">{item.errorMessage}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {errors.pagination.totalPages > 1 && (
                    <div className="pagination">
                      <span>
                        Page {errors.pagination.page} of {errors.pagination.totalPages}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={errorPage <= 1}
                          onClick={() => setErrorPage((p) => p - 1)}
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={errorPage >= errors.pagination.totalPages}
                          onClick={() => setErrorPage((p) => p + 1)}
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {job && (
          <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={actionBusy || job.status === 'PROCESSING'}
              onClick={() => handleAction('delete')}
            >
              Delete
            </button>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {job.hasErrorReport && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={actionBusy}
                  onClick={() => handleAction('download')}
                >
                  Download Report
                </button>
              )}
              {['QUEUED', 'PROCESSING'].includes(job.status) && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={actionBusy || job.cancelRequested}
                  onClick={() => handleAction('cancel')}
                >
                  {job.cancelRequested ? 'Cancelling...' : 'Cancel Job'}
                </button>
              )}
              {['FAILED', 'CANCELLED'].includes(job.status) && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={actionBusy}
                  onClick={() => handleAction('retry')}
                >
                  Retry Job
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
