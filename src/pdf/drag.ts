// Moves cards with the mouse or a finger. The card itself moves along, so one
// sees at once where it will land. A finger has to rest on a card for a moment
// first, because otherwise it scrolls the page.
interface Options {
  card: string; // how to find the cards and their lists
  list: string;
  start: () => void;
  drop: () => void;
  cancel: () => void;
}
interface Drag {
  card: HTMLElement;
  ghost?: HTMLElement;
  id: number;
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  touch: boolean;
  active?: boolean;
  timer?: number;
}

export function sortable(root: HTMLElement, { card: cards, list: lists, start, drop, cancel }: Options) {
  let drag: Drag | null = null;

  const begin = (drag: Drag) => {
    const { card, x, y } = drag;
    const box = card.getBoundingClientRect();
    const ghost = card.cloneNode(true) as HTMLElement;
    drag.ghost = ghost;
    ghost.classList.add('ghost');
    Object.assign(ghost.style, { width: `${box.width}px`, height: `${box.height}px`, left: `${box.left - x}px`, top: `${box.top - y}px` });
    document.body.append(ghost);
    card.classList.add('moving');
    document.documentElement.classList.add('dragging');
    drag.active = true;
    start();
    follow(drag);
    scroll();
  };

  const follow = ({ card, ghost, x, y }: Drag) => {
    if (ghost) ghost.style.transform = `translate(${x}px, ${y}px)`;
    const under = document.elementFromPoint(x, y);
    const target = under?.closest(cards);
    if (!under || target === card || !root.contains(under)) return;
    if (target?.parentNode) {
      const after = target.parentNode === card.parentNode && card.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING;
      target.parentNode.insertBefore(card, after ? target.nextSibling : target);
      return;
    }
    // Free space after the last card of a list
    const list = under.closest(lists);
    const last = list?.lastElementChild;
    if (list && last !== card) {
      const box = last?.getBoundingClientRect();
      if (!box || y > box.bottom || (y > box.top && x > box.right)) list.append(card);
    }
  };

  // Near the edge of the window the page scrolls along.
  const scroll = () => {
    if (!drag?.active) return;
    const edge = 90;
    const by = drag.y < edge ? drag.y - edge : drag.y > innerHeight - edge ? drag.y - innerHeight + edge : 0;
    if (by) {
      scrollBy({ top: by / 5, behavior: 'instant' });
      follow(drag);
    }
    requestAnimationFrame(scroll);
  };

  const end = (done: boolean) => {
    if (!drag) return;
    const { active, ghost, card, timer } = drag;
    clearTimeout(timer);
    drag = null;
    if (!active) return;
    ghost?.remove();
    card.classList.remove('moving');
    document.documentElement.classList.remove('dragging');
    // Letting go must not count as a click on the card.
    const stop = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', stop, { capture: true }), 80);
    if (done) drop();
    else cancel();
  };

  root.addEventListener('pointerdown', (e) => {
    const target = e.target as Element;
    const card = target.closest<HTMLElement>(cards);
    if (!card || drag || e.button || !e.isPrimary || target.closest('[data-still]')) return;
    drag = { card, id: e.pointerId, x: e.clientX, y: e.clientY, fromX: e.clientX, fromY: e.clientY, touch: e.pointerType !== 'mouse' };
    if (drag.touch) drag.timer = window.setTimeout(() => drag && !drag.active && begin(drag), 280);
  });
  addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.active) return follow(drag);
    if (Math.hypot(drag.x - drag.fromX, drag.y - drag.fromY) < 7) return;
    if (drag.touch) end(false);
    else begin(drag);
  });
  addEventListener('pointerup', (e) => e.pointerId === drag?.id && end(true));
  addEventListener('pointercancel', (e) => e.pointerId === drag?.id && end(false));
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !drag?.active) return;
    e.preventDefault();
    end(false);
  });
  // While a card is in the air, a finger must not scroll or open a menu.
  root.addEventListener('touchmove', (e) => drag?.active && e.preventDefault(), { passive: false });
  root.addEventListener('contextmenu', (e) => drag?.touch && e.preventDefault());
}
