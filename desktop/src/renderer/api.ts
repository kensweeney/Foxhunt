import { el } from './dom';

const KEY_STORAGE = 'foxHunt.apiKey';

export async function writeFoxhunt(url: string, init: RequestInit): Promise<Response> {
  return send(url, init, false);
}

async function send(url: string, init: RequestInit, retried: boolean): Promise<Response> {
  const key = localStorage.getItem(KEY_STORAGE);
  if (!key && !retried) {
    const entered = await promptForApiKey('Enter the API key to save changes to the foxhunt server.');
    if (!entered) throw new Error('no API key entered');
    return send(url, init, true);
  }

  const headers = new Headers(init.headers);
  headers.set('X-Api-Key', key ?? '');
  const response = await fetch(url, { ...init, headers });
  if (response.status === 401 && !retried) {
    const entered = await promptForApiKey('The API key was rejected. Enter it again.');
    if (!entered) return response;
    return send(url, init, true);
  }
  return response;
}

function promptForApiKey(message: string): Promise<string | null> {
  return new Promise((resolve) => {
    let saved: string | null = null;
    const input = el('input', { type: 'password', required: true, autocomplete: 'off' });
    const dialog = el('dialog', { className: 'fox-dialog' });

    const form = el('form', { className: 'fox-form' }, [
      el('h2', { textContent: 'API key' }),
      el('p', { className: 'hint', textContent: message }),
      el('label', {}, ['Key', input]),
      el('div', { className: 'dialog-actions' }, [
        el('button', { type: 'button', textContent: 'Cancel', onclick: () => dialog.close() }),
        el('button', { type: 'submit', textContent: 'Save', className: 'primary' }),
      ]),
    ]);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = input.value.trim();
      if (!value) return;
      saved = value;
      localStorage.setItem(KEY_STORAGE, value);
      dialog.close();
    });

    dialog.append(form);
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(saved);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
