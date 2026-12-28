import { useRef, useState } from 'react';
import { uploadCsvWithProgress } from '../api/client.js';

export default function UploadModal({ onClose, onUploaded }) {
  const fileInputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [priority, setPriority] = useState('NORMAL');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  const handleSelectFile = (candidate) => {
    setError('');
    if (!candidate) return;
    if (!candidate.name.toLowerCase().endsWith('.csv')) {
      setError('Please select a valid .csv file.');
      return;
    }
    setFile(candidate);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!file) {
      setError('Select a CSV file before uploading.');
      return;
    }

    setUploading(true);
    setProgress(0);
    setError('');

    try {
      const result = await uploadCsvWithProgress({
        file,
        priority,
        idempotencyKey,
        onProgress: setProgress,
      });
      onUploaded(result);
    } catch (err) {
      setError(err.message || 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="backdrop" role="dialog" aria-modal="true" aria-labelledby="upload-title">
      <div className="modal">
        <div className="modal-header">
          <h3 id="upload-title">Upload Customer CSV</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={uploading}>
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            {error && <div className="alert alert-error">{error}</div>}

            <div
              className={`dropzone ${dragging ? 'active' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                handleSelectFile(e.dataTransfer.files?.[0]);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                hidden
                onChange={(e) => handleSelectFile(e.target.files?.[0])}
              />
              {file ? (
                <>
                  <strong>{file.name}</strong>
                  <p>{(file.size / 1024).toFixed(1)} KB — click to choose a different file</p>
                </>
              ) : (
                <>
                  <strong>Click or drag a CSV file here</strong>
                  <p>Required columns: name, email, phone (max 25 MB)</p>
                </>
              )}
            </div>

            <div className="field">
              <label htmlFor="priority">Queue Priority</label>
              <select
                id="priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                disabled={uploading}
              >
                <option value="HIGH">High (processed first)</option>
                <option value="NORMAL">Normal</option>
                <option value="LOW">Low</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="idempotencyKey">Idempotency Key (optional)</label>
              <input
                id="idempotencyKey"
                type="text"
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
                placeholder="e.g. import-2026-12-batch-1"
                disabled={uploading}
              />
              <div className="field-hint">
                Prevents duplicate jobs if the same upload request is retried.
              </div>
            </div>

            {uploading && (
              <div className="progress-wrap">
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${progress}%` }} />
                </div>
                <span className="progress-text">{progress}%</span>
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={uploading}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={uploading || !file}>
              {uploading ? 'Uploading...' : 'Upload & Queue Job'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
