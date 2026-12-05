// Presentation only: matching, latency measurement and playback never wait for motion.
export class SearchDeck {
  constructor(host) {
    this.host = host;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.motion.addEventListener('change', () => this.clear());
  }
  clear() {
    clearTimeout(this.timer);
    this.host.hidden = true;
    this.host.replaceChildren();
    this.host.removeAttribute('data-stage');
  }
  start(clips, guided = false) {
    this.browseMs = guided ? 2100 : 860;
    this.liftMs = guided ? 1450 : 760;
    this.clear();
    if (this.motion.matches) return;
    this.started = performance.now();
    this.host.hidden = false;
    this.host.dataset.stage = 'browse';
    this.cards = [];
    for (const clip of clips.values()) {
      if (clip.samples && !clip.samples.length) continue;
      const card = document.createElement('div');
      card.className = 'video-card';
      const image = document.createElement('img');
      image.alt = '';
      image.hidden = !clip.poster;
      if (clip.poster) image.src = clip.poster;
      const label = document.createElement('b');
      label.textContent = clip.id.split('/').pop();
      card.append(image, label);
      this.host.append(card);
      this.cards.push({id:clip.id,card,image,label});
      if (this.cards.length === 5) break;
    }
    this.cards.forEach(({card},i) => {
      const offset = i - (this.cards.length - 1) / 2;
      const fan = `translate(${offset * 24}%,${Math.abs(offset)*6}%) rotate(${offset*8}deg) scale(.53)`;
      card.animate([{transform:'translateY(14%) rotate(-8deg) scale(.36)',opacity:0}, {transform:fan,opacity:1}], {duration:guided ? 850 : 430,delay:i*(guided ? 130 : 50),easing:'cubic-bezier(.2,.8,.2,1)',fill:'both'});
    });
  }
  finish(match) {
    if (this.host.hidden) return;
    this.timer = setTimeout(() => {
      if (!match || !this.cards.length) {
        this.host.dataset.stage = 'dismiss';
        this.timer = setTimeout(() => this.clear(),230);
        return;
      }
      const {card,image,label} = this.cards.find(c=>c.id===match.id) ?? this.cards.at(-1);
      // A large library is represented by five covers; bring the actual result into the deck.
      image.src = match.image;
      image.hidden = false;
      label.textContent = match.id.split('/').pop();
      this.host.dataset.stage = 'pick';
      card.classList.add('picked');
      const pose = getComputedStyle(card).transform;
      card.animate([{transform:pose},{offset:.36,transform:'translateY(-8%) rotate(-2deg) scale(.65)'},{transform:'none'}],{duration:this.liftMs,easing:'cubic-bezier(.22,.74,.22,1)',fill:'forwards'});
      this.timer = setTimeout(() => this.clear(),this.liftMs + 20);
    }, Math.max(0,this.browseMs-(performance.now()-this.started)));
  }
}
