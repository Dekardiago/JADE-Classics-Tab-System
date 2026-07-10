const form = document.getElementById('loginForm');
const errorBox = document.getElementById('loginError');
const notice = document.getElementById('loginConfigNotice');

function showError(message) {
  errorBox.textContent = message || '';
}

async function checkSession() {
  try {
    const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
    const data = await res.json();
    if (data.authenticated) {
      location.replace('/admin');
      return;
    }
    if (!data.configured) {
      notice.textContent = 'Admin access is locked because ADMIN_PASSWORD has not been configured in Render. Add the required environment variables, then redeploy.';
      notice.classList.add('show');
      form.querySelector('button').disabled = true;
    }
  } catch {
    showError('Could not contact the server. Please refresh the page.');
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  showError('');
  const button = form.querySelector('button');
  button.disabled = true;
  button.textContent = 'Signing in…';
  const values = Object.fromEntries(new FormData(form).entries());
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values)
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'Login failed');
    location.replace('/admin');
  } catch (err) {
    showError(err.message);
    button.disabled = false;
    button.textContent = 'Sign in securely';
  }
});

checkSession();
