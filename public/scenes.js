(() => {
    try { localStorage.removeItem('user'); } catch {}
    const scenes = ['river', 'meadow', 'rain', 'stars', 'lanterns', 'coast', 'books', 'forest'];
    const root = document.documentElement;
    let previous;
    try { previous = sessionStorage.getItem('lastScene'); } catch {}
    const choices = scenes.filter(scene => scene !== previous);
    const scene = choices[Math.floor(Math.random() * choices.length)];
    try { sessionStorage.setItem('lastScene', scene); } catch {}

    const start = performance.now();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.classList.add('scene-loading');
    const image = new Image();
    image.fetchPriority = 'high';

    function reveal() {
        const delay = reduced ? 0 : Math.max(0, 850 - (performance.now() - start));
        setTimeout(() => root.classList.remove('scene-loading'), delay);
    }

    // Keep the form usable even if the image request stalls.
    const timeout = setTimeout(reveal, 4500);
    image.onerror = () => {
        clearTimeout(timeout);
        reveal();
    };
    image.onload = async () => {
        try { await image.decode(); } catch {}
        root.style.setProperty('--scene', 'url("' + image.src + '")');
        clearTimeout(timeout);
        requestAnimationFrame(() => requestAnimationFrame(reveal));
    };
    image.src = '/' + scene + '.png';
})();
/* The little tabby rests its paws on the top edge of the form. */
document.addEventListener('DOMContentLoaded', () => {
    const card = document.querySelector('.form-container');
    if (!card) return;
    card.insertAdjacentHTML('afterbegin', `
        <svg class="tabby" aria-hidden="true" viewBox="0 0 148 94" fill="#ffbf77" stroke="#57352a" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
            <g class="cat-head">
                <path d="M25 78Q13 64 25 42L25 15Q25 4 34 10L55 24Q74 18 93 24L114 10Q123 4 123 15L123 42Q135 64 123 78Z"/>
                <path fill="#ec937a" stroke="none" d="M32 36L32 17L47 27ZM116 36L116 17L101 27Z"/>
                <path fill="#d48042" stroke="none" d="M60 24Q65 43 68 23L72 23Q76 49 80 23L84 24Q87 42 92 25Q74 20 60 24"/>
                <path fill="#fff1d7" stroke="none" d="M44 77Q50 60 74 59Q98 60 104 77Z"/>
                <g stroke="none" fill="#ee9071"><ellipse cx="42" cy="62" rx="8" ry="4"/><ellipse cx="106" cy="62" rx="8" ry="4"/></g>
                <g class="eyes" fill="#482b26" stroke="none"><ellipse cx="52" cy="52" rx="4" ry="6"/><ellipse cx="96" cy="52" rx="4" ry="6"/></g>
                <path class="closed-eyes" d="M46 52q6 6 12 0M90 52q6 6 12 0" fill="none"/>
                <path d="M71 58h6l-3 3zM74 61q-5 8-10 2M74 61q5 8 10 2M30 59L10 55M30 65L13 69M118 59L138 55M118 65L135 69" fill="#57352a"/>
            </g>
            <g fill="#fff1d7">
                <path d="M30 80c0-18 29-18 29 0q0 10-14 10T30 80M89 80c0-18 29-18 29 0q0 10-14 10T89 80"/>
                <path d="M40 89v-5m9 5v-5m50 5v-5m9 5v-5"/>
            </g>
        </svg>`);
});
