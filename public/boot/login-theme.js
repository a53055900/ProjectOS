(function(){
  var root = document.documentElement;
  var themeBtn = document.getElementById('themeBtn');
  var themeIcon = document.getElementById('themeIcon');
  var sun = '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6"/>';
  var moon = '<path d="M20 14.2A8.4 8.4 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2z"/>';
  var THEME_KEY = 'theme';           /* 与主应用共用同一主题键，登录后不跳色 */

  function paint(mode){
    var dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    root.style.colorScheme = dark ? 'dark' : 'light';
    themeIcon.innerHTML = dark ? moon : sun;
  }
  var stored = null;
  try { stored = localStorage.getItem(THEME_KEY); } catch(e){}
  paint(stored || 'system');
  themeBtn.addEventListener('click', function(){
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    paint(next);
    try { localStorage.setItem(THEME_KEY, next); } catch(e){}
  });

  var acct = document.getElementById('acct');
  var pwd  = document.getElementById('pwd');
  var acctWrap = document.getElementById('acctWrap');
  var pwdWrap  = document.getElementById('pwdWrap');
  var acctErr  = document.getElementById('acctErr');
  var pwdErr   = document.getElementById('pwdErr');
  var eyeBtn = document.getElementById('eyeBtn');
  var eyeIcon = document.getElementById('eyeIcon');
  var open = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="2.8"/>';
  var shut = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="2.8"/><path d="M3.6 3.6l16.8 16.8"/>';

  eyeBtn.addEventListener('click', function(){
    var show = pwd.type === 'password';
    pwd.type = show ? 'text' : 'password';
    eyeIcon.innerHTML = show ? shut : open;
    eyeBtn.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
    pwd.focus();
  });

  var capsHint = document.getElementById('capsHint');
  pwd.addEventListener('keyup', function(e){
    if(typeof e.getModifierState === 'function'){
      capsHint.classList.toggle('show', e.getModifierState('CapsLock'));
    }
  });
  pwd.addEventListener('blur', function(){ capsHint.classList.remove('show'); });

  var captchaRow = document.getElementById('captchaRow');
  var captcha = document.getElementById('captcha');
  var captchaWrap = document.getElementById('captchaWrap');
  var captchaErr = document.getElementById('captchaErr');
  var captchaHint = document.getElementById('captchaHint');
  var captchaToken = '';
  function showCaptcha(c){
    if(!c || !c.q) return;
    captchaToken = c.token || '';
    captchaHint.textContent = '请算：' + c.q;
    captchaHint.style.display = 'inline-block';
    captchaHint.style.color = '#0a58ff';
    captchaHint.style.fontWeight = '700';
    captchaHint.style.fontSize = '12px';
    captchaHint.style.letterSpacing = '.2px';
    captchaHint.style.background = 'rgba(10,88,255,.10)';
    captchaHint.style.borderRadius = '999px';
    captchaHint.style.padding = '1px 8px';
    captcha.placeholder = c.q.replace(' = ?', '');
    captchaErr.classList.remove('show');
    captchaWrap.classList.remove('bad');
    captchaRow.style.display = '';
    captcha.value = '';
    captcha.focus();
  }
  var form = document.getElementById('loginForm');
  var submitBtn = document.getElementById('submitBtn');
  var spin = document.getElementById('spin');
  var btnText = document.getElementById('btnText');
  var btnArrow = document.getElementById('btnArrow');
  var msg = document.getElementById('msg');
  var tip = document.getElementById('tip');
  var card = document.getElementById('card');
  var REMEMBER_KEY = 'gcznt-login-account';
  var SECRET_KEY   = 'gcznt-login-secret';
  var AUTOSKIP_KEY = 'gcznt-login-autoskip';
  var rememberEl   = document.getElementById('remember');
  var SALT = 'gcznt.login.2026';

  /* 轻量混淆：只是避免密码在 localStorage 里"一眼可见"，不构成加密 */
  function mask(str){
    try{
      var out = '';
      for(var i=0;i<str.length;i++){
        out += String.fromCharCode(str.charCodeAt(i) ^ SALT.charCodeAt(i % SALT.length));
      }
      return 'v1:' + btoa(unescape(encodeURIComponent(out)));
    }catch(e){ return ''; }
  }
  function unmask(v){
    try{
      if(!v || v.indexOf('v1:') !== 0) return '';
      var raw = decodeURIComponent(escape(atob(v.slice(3))));
      var out = '';
      for(var i=0;i<raw.length;i++){
        out += String.fromCharCode(raw.charCodeAt(i) ^ SALT.charCodeAt(i % SALT.length));
      }
      return out;
    }catch(e){ return ''; }
  }

  var savedPwd = '';
  try {
    /* 安全：不再回填密码，并清除历史版本残留的本地密码 */
    try { localStorage.removeItem(SECRET_KEY); } catch(e) {}
    var savedAcct = localStorage.getItem(REMEMBER_KEY);
    if(savedAcct){
      acct.value = savedAcct;
      rememberEl.checked = true;
    }
  } catch(e){}

  function clearErr(){
    acctWrap.classList.remove('bad'); pwdWrap.classList.remove('bad');
    acctErr.classList.remove('show'); pwdErr.classList.remove('show');
    msg.classList.remove('show','bad'); msg.textContent = '';
  }
  [acct, pwd].forEach(function(el){
    el.addEventListener('input', function(){
      acctWrap.classList.remove('bad'); pwdWrap.classList.remove('bad');
      acctErr.classList.remove('show'); pwdErr.classList.remove('show');
    });
  });

  function say(text, bad){
    msg.textContent = text;
    msg.classList.add('show');
    msg.classList.toggle('bad', !!bad);
  }
  function shake(){
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
    setTimeout(function(){ card.classList.remove('shake'); }, 420);
  }

  function busy(on){
    submitBtn.disabled = on;
    spin.hidden = !on;
    btnArrow.style.display = on ? 'none' : '';
    btnText.textContent = on ? '校验中' : '登 录';
  }

  function sessionStore(data, keep){
    try {
      var s = {
        username: String((data && data.username) || acct.value.trim()),
        csrfToken: String((data && data.csrfToken) || ''),
        role: (data && data.role) || 'admin',
        employeeId: (data && data.employeeId) || null,
        workspaceId: (data && data.workspaceId) || null,
        mustSetPassword: !!(data && data.mustSetPassword),
        permissions: (data && data.permissions) || null
      };
      /* 登录成功：清掉防抖标记，下一次打开首页可以正常走服务端会话校验 */
      try { localStorage.removeItem('projectos.bootJumpAt'); } catch(e){}
      try { sessionStorage.removeItem('projectos.authExpiredAt'); } catch(e){}
      sessionStorage.setItem('projectos.server.session', JSON.stringify(s));
      sessionStorage.setItem('projectos.server.csrf', s.csrfToken);
      if(!sessionStorage.getItem('projectos.server.workspace')){
        sessionStorage.setItem('projectos.server.workspace', s.workspaceId || 'legacy');
      }
      /* 安全：只记住账号，密码不写入任何本地存储 */
      if(keep){
        localStorage.setItem(REMEMBER_KEY, acct.value.trim());
        sessionStorage.removeItem(AUTOSKIP_KEY);
      } else {
        localStorage.removeItem(REMEMBER_KEY);
      }
      try { localStorage.removeItem(SECRET_KEY); } catch(e) {}
    } catch(e){}
  }

  form.addEventListener('submit', function(e){
    e.preventDefault();
    clearErr();
    var bad = false;
    if(!acct.value.trim()){ acctWrap.classList.add('bad'); acctErr.classList.add('show'); bad = true; }
    if(!pwd.value.trim()){ pwdWrap.classList.add('bad'); pwdErr.classList.add('show'); bad = true; }
    if(captchaRow.style.display !== 'none' && !captcha.value.trim()){ captchaWrap.classList.add('bad'); captchaErr.classList.add('show'); bad = true; }
    if(bad){ (acct.value.trim() ? pwd : acct).focus(); shake(); return; }

    busy(true);
    fetch('/api/v1/auth/login', {
      method:'POST',
      credentials:'same-origin',
      headers:{ 'Content-Type':'application/json' },
      body: JSON.stringify({ username: acct.value.trim(), password: pwd.value, captchaAnswer: captcha.value.trim(), captchaToken: captchaToken })
    }).then(function(res){
      return res.json().catch(function(){ return {}; }).then(function(body){
        return { status: res.status, body: body };
      });
    }).then(function(r){
      var data = (r.body && r.body.data) || null;
      if(r.status === 200 && data){
        sessionStore(data, rememberEl.checked);
        busy(false);
        submitBtn.classList.add('ok');
        btnText.textContent = '已进入';
        btnArrow.style.display = 'none';
        say('登录成功，正在进入工作台…', false);
        setTimeout(function(){ location.replace((function(){try{var n=new URLSearchParams(location.search).get('next');if(n&&n.charAt(0)==='/'){var sl=n.split('#');return sl[0]+'#'+(sl[1]||'/')}return '/';}catch(e){return '/'}})()); }, 480);
        return;
      }
      busy(false);
      var code = (r.body && r.body.error && r.body.error.code) || '';
      if(r.body && r.body.captcha) showCaptcha(r.body.captcha);
      if(code === 'CAPTCHA_REQUIRED'){
        showCaptcha(r.body && r.body.captcha);
        say('请输入上方验证码后再登录', true);
        shake();
        return;
      }
      if(code === 'ACCOUNT_LOCKED'){
        say((r.body && r.body.error && r.body.error.message) || '账号已锁定，请稍后再试或联系管理员', true);
        return;
      }
      if(r.status === 401 || code === 'INVALID_CREDENTIALS'){
        /* 自动登录失败后不再循环尝试，避免触发次数限制 */
        if(autoTried){ try{ sessionStorage.setItem(AUTOSKIP_KEY, '1'); }catch(e){} }
        pwdWrap.classList.add('bad');
        pwdErr.textContent = '账号或密码不正确，请重试';
        pwdErr.classList.add('show');
        pwd.select();
        shake();
      } else if(r.status === 403){
        say('会话校验失败（403），请刷新页面后重试。', true);
      } else if(r.status === 429){
        say((r.body && r.body.error && r.body.error.message) || '尝试次数过多，请稍后再登录。', true);
      } else {
        say('登录失败：' + (code || ('HTTP ' + r.status)) , true);
      }
    }).catch(function(){
      busy(false);
      say('无法连接服务器，请检查网络或稍后重试。', true);
      setStatus('bad', '服务连接异常');
    });
  });

  /* 记住过密码 → 打开即自动登录一次（失败不重试） */
  var autoTried = false;
  (function(){
    if(!savedPwd || !acct.value.trim()) return;
    /* ?relogin=1 显式跳过自动登录，方便切换账号 */
    if(/[?&]relogin=1/.test(location.search)) return;
    try { if(sessionStorage.getItem(AUTOSKIP_KEY) === '1') return; } catch(e){}
    autoTried = true;
    setTimeout(function(){
      if(!pwd.value || submitBtn.disabled) return;
      if(typeof form.requestSubmit === 'function') form.requestSubmit();
      else submitBtn.click();
    }, 520);
  })();

  document.getElementById('forgotBtn').addEventListener('click', function(){
    tip.hidden = !tip.hidden;
  });
  document.getElementById('applyBtn').addEventListener('click', function(){
    tip.hidden = false;
    tip.textContent = '请联系管理员开通账号，开通后即可使用工号或账号登录。';
    acct.focus();
  });

  /* 从「退出登录」回来时给一句说明，并聚焦密码框方便切换 */
  if(/[?&]relogin=1/.test(location.search)){
    setTimeout(function(){
      say('已退出登录 · 可直接输入其他账号登录', false);
      try { if(acct.value.trim()) pwd.focus(); else acct.focus(); } catch(e){}
    }, 400);
  }

  /* 服务连通状态（真实探活） */
  var sys = document.getElementById('sysStatus');
  var sysText = document.getElementById('sysStatusText');
  function setStatus(kind, text){
    sys.className = 'status ' + (kind || '');
    sysText.textContent = text;
  }
  fetch('/api/v1/auth/session', { credentials:'same-origin', cache:'no-store' })
    .then(function(r){
      if(r.ok) setStatus('ok', '服务正常 · 已连通');
      else if(r.status === 401) setStatus('ok', '服务正常 · 待登录');
      else setStatus('', '服务响应 ' + r.status);
    })
    .catch(function(){ setStatus('bad', '服务连接异常'); });
})();
