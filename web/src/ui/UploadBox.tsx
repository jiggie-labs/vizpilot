import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { LoadError, Spinner } from './bits';

const MAX_MB = 10;

export function UploadBox() {
  const nav = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const upload = async (file: File | undefined) => {
    if (!file || busy) return;
    if (!/\.(csv|tsv|json)$/i.test(file.name)) return setError('That file type is not supported. Use a .csv, .tsv or .json file.');
    if (file.size > MAX_MB * 1024 * 1024) return setError(`That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_MB} MB.`);
    setBusy(file.name);
    setError(null);
    try { nav(`/datasets/${(await api.upload(file)).id}`); } catch (e) { setError(errorMessage(e)); setBusy(null); }
  };

  return (
    <div
      className={`card upload ${over ? 'is-over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); setOver(false); void upload(e.dataTransfer.files[0]); }}
    >
      <strong>Upload a dataset</strong>
      {busy ? <Spinner label={`Reading ${busy}`} /> : (
        <>
          <span className="muted">Drop a CSV, TSV or JSON file here and see which charts fit it.</span>
          <button type="button" className="btn btn-primary" onClick={() => input.current?.click()}>Choose a file</button>
          <input
            ref={input} type="file" hidden aria-label="Dataset file" accept=".csv,.tsv,.json,text/csv,text/tab-separated-values,application/json"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void upload(f); }}
          />
        </>
      )}
      <small className="muted">Up to {MAX_MB} MB, 50,000 rows and 20 columns. JSON must be a list of objects.</small>
      {error && <LoadError message={error} />}
    </div>
  );
}
