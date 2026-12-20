/* ---------- 登录页交互动效层 ---------- */
(function(){
  var reduce = false;
  try { reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch(e){}
  var fine = false;
  try { fine = matchMedia('(hover: hover) and (pointer: fine)').matches; } catch(e){}

  /* ===== 1. 3D 透视轮播 + 液态指示器 ===== */
  var flow = document.getElementById('flow');
  var dots = document.getElementById('flowDots');
  var pill = document.getElementById('flowPill');
  if(flow && dots && pill){
    var cards = [].slice.call(flow.querySelectorAll('.flow-card'));
    var btns  = [].slice.call(dots.querySelectorAll('button'));
    var active = 0, timer = 0, hovering = false;

    function movePill(){
      var b = btns[active];
      if(!b) return;
      var box = dots.getBoundingClientRect();
      var r = b.getBoundingClientRect();
      if(!r.width) return;
      pill.style.left = (r.left - box.left) + 'px';
      pill.style.width = r.width + 'px';
      if(!reduce){
        pill.classList.add('stretch');
        setTimeout(function(){ pill.classList.remove('stretch'); }, 200);
      }
    }

    function layout(){
      cards.forEach(function(c, i){
        var off = i - active;
        var a = Math.abs(off);
        var dir = off === 0 ? 0 : (off > 0 ? 1 : -1);
        var x = dir * (252 + a * 44);
        var z = -a * 180;
        var ry = -dir * 30;
        var sc = off === 0 ? 1 : Math.max(0.72, 1 - a * 0.16);
        var op = a >= 2 ? 0 : (a === 0 ? 1 : 0.62);
        c.style.transform = 'translateX(' + x + 'px) translateZ(' + z + 'px) rotateY(' + ry + 'deg) scale(' + sc + ')';
        c.style.opacity = op;
        c.style.zIndex = 10 - a;
        c.style.pointerEvents = a >= 2 ? 'none' : 'auto';
        c.classList.toggle('is-on', off === 0);
        c.setAttribute('aria-selected', off === 0 ? 'true' : 'false');
      });
      btns.forEach(function(b, i){ b.setAttribute('aria-selected', i === active ? 'true' : 'false'); });
      movePill();
    }

    function go(i){
      active = (i + cards.length) % cards.length;
      layout();
    }

    cards.forEach(function(c, i){
      c.addEventListener('click', function(){ go(i); restart(); });
      c.addEventListener('mouseenter', function(){ hovering = true; clearInterval(timer); });
      c.addEventListener('mouseleave', function(){ hovering = false; restart(); });
    });
    btns.forEach(function(b, i){ b.addEventListener('click', function(){ go(i); restart(); }); });

    function restart(){
      clearInterval(timer);
      if(reduce || hovering) return;
      timer = setInterval(function(){
        if(document.hidden) return;
        go(active + 1);
      }, 5200);
    }

    document.addEventListener('keydown', function(e){
      if(e.key === 'ArrowRight'){ go(active + 1); restart(); }
      if(e.key === 'ArrowLeft'){ go(active - 1); restart(); }
    });

    layout();
    movePill();
    restart();
    window.addEventListener('resize', function(){ layout(); });
    window.addEventListener('orientationchange', function(){ setTimeout(layout, 260); });
  }

  /* ===== 2. 聚光 + 3D 倾斜（≤4°） ===== */
  function spotlight(el, maxDeg){
    if(!el || reduce) return;
    var raf = 0, mx = 0, my = 0;
    el.addEventListener('pointermove', function(e){
      if(e.pointerType === 'touch') return;
      var r = el.getBoundingClientRect();
      if(!r.width) return;
      mx = (e.clientX - r.left) / r.width;
      my = (e.clientY - r.top) / r.height;
      if(!raf) raf = requestAnimationFrame(function(){
        raf = 0;
        el.style.setProperty('--mx', (mx * 100).toFixed(1) + '%');
        el.style.setProperty('--my', (my * 100).toFixed(1) + '%');
        if(fine && maxDeg){
          var rx = (0.5 - my) * maxDeg * 2;
          var ry = (mx - 0.5) * maxDeg * 2;
          el.style.transform = 'perspective(1400px) rotateX(' + rx.toFixed(2) + 'deg) rotateY(' + ry.toFixed(2) + 'deg)';
        }
      });
    }, { passive: true });
    el.addEventListener('pointerleave', function(){
      if(fine && maxDeg) el.style.transform = '';
    });
  }

  var cardEl = document.getElementById('card');
  if(cardEl){
    spotlight(cardEl, 2.6);
    /* 入场动画结束后让 inline transform 可用 */
    cardEl.addEventListener('animationend', function(e){
      if(e.animationName === 'card-in') cardEl.style.animation = 'none';
    }, { once: true });
  }
  [].slice.call(document.querySelectorAll('.flow-card')).forEach(function(c){ spotlight(c, 2); });

  /* ===== 3. 按钮点击涟漪 ===== */
  function ripple(el){
    if(!el || reduce) return;
    el.addEventListener('pointerdown', function(e){
      var r = el.getBoundingClientRect();
      var s = document.createElement('span');
      var d = Math.max(r.width, r.height) * 1.6;
      s.style.cssText = 'position:absolute;left:' + (e.clientX - r.left - d / 2) + 'px;top:' + (e.clientY - r.top - d / 2) +
        'px;width:' + d + 'px;height:' + d + 'px;border-radius:50%;pointer-events:none;' +
        'background:radial-gradient(circle,rgba(255,255,255,.55),rgba(255,255,255,0) 70%);' +
        'transform:scale(.2);opacity:.9;transition:transform .55s cubic-bezier(.2,.7,.2,1),opacity .55s ease;z-index:0';
      el.appendChild(s);
      requestAnimationFrame(function(){
        s.style.transform = 'scale(1)';
        s.style.opacity = '0';
      });
      setTimeout(function(){ if(s.parentNode) s.parentNode.removeChild(s); }, 620);
    });
  }
  ripple(document.getElementById('submitBtn'));
  ripple(document.getElementById('themeBtn'));
})();
