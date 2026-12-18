// Settings → Account (change username and/or password with current-password confirmation).

import { h, toast } from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import { sectionHead } from '../settings-shared.js';

export function renderAccountSettings(host) {
  const refs = state.settingsRefs;
  refs.section = 'account';
  const currentInput = h('input', {
    type: 'password', id: 'acct-current', class: 'input', autocomplete: 'current-password', required: true,
  });
  const usernameInput = h('input', {
    type: 'text', id: 'acct-username', class: 'input', autocomplete: 'username', placeholder: state.username || '',
  });
  const passwordInput = h('input', {
    type: 'password', id: 'acct-password', class: 'input', autocomplete: 'new-password',
    placeholder: 'Leave blank to keep current password',
  });
  const messageEl = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const submitBtn = h('button', { type: 'submit', class: 'btn btn-primary', id: 'acct-save' }, 'Update account');
  const updateUserLabel = () => {
    const el = document.getElementById('current-user');
    if (el) el.textContent = state.username || '';
  };

  const form = h('form', {
    class: 'card account-form',
    onsubmit: async (event) => {
      event.preventDefault();
      messageEl.hidden = true;
      const currentPassword = currentInput.value;
      const username = usernameInput.value.trim();
      const password = passwordInput.value;
      if (!currentPassword) {
        messageEl.textContent = 'Current password is required.';
        messageEl.hidden = false;
        currentInput.focus();
        return;
      }
      if (!username && !password) {
        messageEl.textContent = 'Enter a new username or a new password.';
        messageEl.hidden = false;
        return;
      }
      const body = { currentPassword };
      if (username) body.username = username;
      if (password) body.password = password;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Updating…';
      try {
        const result = await api('/api/account', { method: 'POST', body });
        if (result && result.username) {
          state.username = result.username;
          updateUserLabel();
          usernameInput.placeholder = result.username;
        }
        currentInput.value = '';
        usernameInput.value = '';
        passwordInput.value = '';
        toast('Account updated', 'success');
      } catch (err) {
        messageEl.textContent = err.message || 'Could not update account.';
        messageEl.hidden = false;
        toast(err.message, 'error');
      } finally {
        if (submitBtn.isConnected) { submitBtn.disabled = false; submitBtn.textContent = 'Update account'; }
      }
    },
  },
  h('div', { class: 'field' }, h('label', { for: 'acct-current' }, 'Current password (required)'), currentInput),
  h('div', { class: 'field' }, h('label', { for: 'acct-username' }, 'New username (optional)'), usernameInput),
  h('div', { class: 'field' }, h('label', { for: 'acct-password' }, 'New password (optional)'), passwordInput),
  messageEl,
  h('div', { class: 'form-actions' }, submitBtn));

  host.appendChild(h('div', { class: 'settings-panel' },
    sectionHead('Account', 'Change your sign-in username or password. You must enter your current password to make any change.'),
    form));
}
