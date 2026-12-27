(function(){var d=document;
d.querySelectorAll('.menu-btn').forEach(function(b){var n=d.getElementById(b.getAttribute('aria-controls'));if(!n)return;
function set(o){b.setAttribute('aria-expanded',String(o));n.classList.toggle('open',o)}
b.addEventListener('click',function(){set(b.getAttribute('aria-expanded')!=='true')});
n.addEventListener('click',function(e){if(e.target.closest('a'))set(false)});
d.addEventListener('keydown',function(e){if(e.key==='Escape'&&b.getAttribute('aria-expanded')==='true'){set(false);b.focus()}})});
d.querySelectorAll('form[data-stub]').forEach(function(f){f.addEventListener('submit',function(e){e.preventDefault();
var m=f.querySelector('.form-done'),w=f.querySelector('.form-fields');if(w)w.hidden=true;f.querySelectorAll('.qform-title,.qform-intro').forEach(function(x){x.hidden=true});if(m){m.hidden=false;m.focus()}})});
d.querySelectorAll('[data-ba]').forEach(function(s){var r=s.querySelector('input'),t=s.querySelector('.ba-stage');if(!r||!t)return;
function u(){t.style.setProperty('--pos',r.value+'%')}r.addEventListener('input',u);u()})})();
