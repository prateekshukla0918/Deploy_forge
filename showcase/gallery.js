const tabs = [...document.querySelectorAll('[role="tab"]')];
const panels = tabs.map(tab => document.getElementById(tab.getAttribute("aria-controls")));
const dialog = document.querySelector('dialog');
const full = dialog.querySelector('.full');
const image = full.querySelector('img');
let current = 0;

function select(index, focus = false) {
  current = (index + tabs.length) % tabs.length;
  tabs.forEach((tab, n) => {
    tab.setAttribute('aria-selected', String(n === current));
    tab.tabIndex = n === current ? 0 : -1;
    panels[n].hidden = n !== current;
  });
  if (focus) tabs[current].focus({preventScroll: true});
  const strip = tabs[current].parentElement;
  if (strip.scrollWidth > strip.clientWidth) {
    strip.scrollLeft = tabs[current].offsetLeft - (strip.clientWidth - tabs[current].offsetWidth) / 2;
  }
  if (dialog.open) loadImage();
}
function loadImage() {
  const original = panels[current].querySelector('img');
  document.getElementById('viewer-title').textContent = tabs[current].textContent + ' · Local screenshot';
  image.src = original.src;
  image.alt = original.alt;
  image.classList.remove('zoom');
  full.scrollTo(0,0);
}
function expand(event) {
  event.preventDefault();
  dialog.showModal();
  loadImage();
}
tabs.forEach((tab,n) => {
  tab.addEventListener('click', () => select(n));
  tab.addEventListener('keydown', event => {
    const next = {ArrowLeft:n-1, ArrowRight:n+1, Home:0, End:tabs.length-1}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(next,true);
  });
  panels[n].querySelector('a').addEventListener('click',expand);
});
document.querySelector('.expand').addEventListener('click',expand);
document.getElementById('prev').addEventListener('click',()=>select(current-1));
document.getElementById('next').addEventListener('click',()=>select(current+1));
document.getElementById('close').addEventListener('click',()=>dialog.close());
dialog.addEventListener('keydown', event => {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    select(current + (event.key === 'ArrowLeft' ? -1 : 1));
  }
});
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => tabs[current].focus({preventScroll:true}));
image.addEventListener('click', () => image.classList.toggle('zoom'));
