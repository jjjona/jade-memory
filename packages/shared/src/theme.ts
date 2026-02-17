export const THEME_CSS = `
  :root {
    --bg: #1a1a1a;
    --bg-card: #242424;
    --bg-hover: #2a2a2a;
    --bg-input: #1e1e1e;
    --border: #333;
    --text: #c4b89a;
    --text-muted: #8a8070;
    --accent: #7a8450;
    --accent-hover: #8a9460;
    --danger: #a04040;
    --danger-hover: #b04848;
    --badge-fact: #4a6a7a;
    --badge-preference: #6a5a7a;
    --badge-decision: #7a6a4a;
    --badge-procedure: #4a7a5a;
    --badge-troubleshooting: #7a4a4a;
    --badge-general: #5a5a5a;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }

  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.6;
  }

  a { color: var(--accent); text-decoration: none; }
  a:hover { color: var(--accent-hover); }

  .container { max-width: 900px; margin: 0 auto; padding: 0 20px; }

  header {
    background: var(--bg-card);
    border-bottom: 1px solid var(--border);
    padding: 16px 0;
    margin-bottom: 24px;
  }

  header .container {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }

  header h1 { font-size: 1.2rem; color: var(--accent); white-space: nowrap; }

  .search-box {
    flex: 1;
    max-width: 400px;
    padding: 8px 12px;
    background: var(--bg-input);
    border: 1px solid var(--border);
    border-radius: 6px;
    color: var(--text);
    font-size: 0.9rem;
  }

  .search-box:focus { outline: none; border-color: var(--accent); }

  .btn {
    padding: 8px 16px;
    border: none;
    border-radius: 6px;
    cursor: pointer;
    font-size: 0.85rem;
    transition: background 0.15s;
  }

  .btn-primary { background: var(--accent); color: #fff; }
  .btn-primary:hover { background: var(--accent-hover); }
  .btn-danger { background: var(--danger); color: #fff; }
  .btn-danger:hover { background: var(--danger-hover); }
  .btn-ghost { background: transparent; color: var(--text-muted); border: 1px solid var(--border); }
  .btn-ghost:hover { background: var(--bg-hover); }

  .filters { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 20px; }

  .pill {
    padding: 4px 12px;
    border-radius: 16px;
    font-size: 0.8rem;
    cursor: pointer;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text-muted);
    transition: all 0.15s;
  }

  .pill.active { background: var(--accent); color: #fff; border-color: var(--accent); }
  .pill:hover:not(.active) { background: var(--bg-hover); }

  .card {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 16px;
    margin-bottom: 12px;
    cursor: pointer;
    transition: border-color 0.15s;
  }

  .card:hover { border-color: var(--accent); }

  .card-header {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .badge {
    padding: 2px 8px;
    border-radius: 4px;
    font-size: 0.75rem;
    color: #ddd;
  }

  .badge-fact { background: var(--badge-fact); }
  .badge-preference { background: var(--badge-preference); }
  .badge-decision { background: var(--badge-decision); }
  .badge-procedure { background: var(--badge-procedure); }
  .badge-troubleshooting { background: var(--badge-troubleshooting); }
  .badge-general { background: var(--badge-general); }

  .tag { color: var(--accent); font-size: 0.75rem; }

  .content-preview {
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 0.9rem;
    max-height: 120px;
    overflow: hidden;
  }

  .pagination {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    margin: 24px 0;
    font-size: 0.85rem;
    color: var(--text-muted);
  }

  .modal-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,0.7);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 100;
  }

  .modal {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 24px;
    max-width: 700px;
    width: 90%;
    max-height: 80vh;
    overflow-y: auto;
  }

  .modal h2 { margin-bottom: 16px; font-size: 1.1rem; color: var(--accent); }
  .modal .content { white-space: pre-wrap; word-break: break-word; }
  .modal .meta { color: var(--text-muted); font-size: 0.8rem; margin-bottom: 12px; }
  .modal .actions { margin-top: 16px; display: flex; gap: 8px; justify-content: flex-end; }

  .stats { color: var(--text-muted); font-size: 0.85rem; margin-bottom: 16px; }

  .empty { text-align: center; color: var(--text-muted); padding: 40px; }

  /* Login / Setup */
  .auth-container {
    max-width: 380px;
    margin: 100px auto;
    padding: 32px;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 8px;
  }

  .auth-container h1 {
    color: var(--accent);
    font-size: 1.3rem;
    margin-bottom: 8px;
  }

  .auth-container p {
    color: var(--text-muted);
    font-size: 0.85rem;
    margin-bottom: 20px;
  }

  .auth-container label {
    display: block;
    font-size: 0.85rem;
    margin-bottom: 4px;
    color: var(--text-muted);
  }

  .auth-container input {
    width: 100%;
    padding: 10px 12px;
    background: var(--bg-input);
    border: 1px solid var(--border);
    border-radius: 6px;
    color: var(--text);
    font-size: 0.9rem;
    margin-bottom: 14px;
  }

  .auth-container input:focus { outline: none; border-color: var(--accent); }
  .auth-container .btn { width: 100%; padding: 10px; }
  .auth-error { color: var(--danger); font-size: 0.85rem; margin-bottom: 12px; display: none; }
`;
