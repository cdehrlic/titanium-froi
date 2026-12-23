const $ = i => document.getElementById(i);
$('f').onsubmit = async e => {
  e.preventDefault(); $('go').disabled = true; $('msg').textContent = '';
  try {
    const r = await fetch('/api/cs/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CS': '1' }, body: JSON.stringify({ email: $('email').value, password: $('password').value, code: $('code').value }) });
    const j = await r.json();
    if (r.ok && j.ok) return location.replace('/claims');
    if (j.step) {
      $('s1').hidden = true; $('s2').hidden = false; $('code').required = true;
      if (j.step === 'enroll') { $('enroll').hidden = false; $('key').textContent = j.secret; $('uri').href = j.uri; }
      $('code').focus();
    } else { $('msg').textContent = j.error || 'Could not log in.'; $('code').value = ''; }
  } catch (x) { $('msg').textContent = 'Could not reach the server. Try again.'; }
  $('go').disabled = false;
};
