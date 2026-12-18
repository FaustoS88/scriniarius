import { useState, type ChangeEvent } from 'react';
import { apiFetch, errorMessage } from '../api';

// A 401 calls `onSignedOut`, and the page asks for the password
export function PdfUploader({
  onSignedOut,
  onIndexed,
}: {
  onSignedOut: () => void;
  onIndexed?: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.[0]) {
      setFile(e.target.files[0]);
      setMessage(null);
    }
  };

  const upload = async () => {
    if (!file) {
      setMessage('No file selected');
      return;
    }
    setUploading(true);
    try {
      // Sent as multipart, as it is; the browser sets the Content-Type with its boundary
      const form = new FormData();
      form.append('title', file.name);
      form.append('file', file);
      const resp = await apiFetch('/search/index', {
        method: 'POST',
        body: form,
      });

      if (resp.status === 401) {
        onSignedOut();
        return;
      }
      if (!resp.ok) {
        throw new Error(`Upload failed: ${await errorMessage(resp)}`);
      }
      const body = await resp.json();
      setMessage(`Indexed with ID ${body.indexed}`);
      onIndexed?.();
    } catch (err: unknown) {
      setMessage(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="upload">
      <h2>Upload a PDF or a photo</h2>
      {/* The types the API takes; it reads scans and photos with Tesseract */}
      <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={onFileChange} />
      <button onClick={upload} disabled={!file || uploading}>
        {uploading ? 'Uploading…' : 'Upload'}
      </button>
      {message && <p>{message}</p>}
    </div>
  );
}