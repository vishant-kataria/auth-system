(async () => {
    const card = document.querySelector('.form-container');
    card.hidden = true;
    const signIn = () => location.replace('/signin/signin.html');
    // Never display a previously cached account after logout or session expiry.
    window.addEventListener('pagehide', () => { card.hidden = true; });
    window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

    try {
        const response = await fetch('/api/session', { cache: 'no-store' });
        if (!response.ok) return signIn();
        const user = await response.json();
        for (const [id, value] of [['account-name', user.username || user.email],
            ['p-username', user.username], ['p-email', user.email]]) {
            const field = document.getElementById(id);
            if (field) field.textContent = value;
        }
        card.hidden = false;
    } catch {
        return signIn();
    }

    document.getElementById('logoutBtn')?.addEventListener('click', async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
            const response = await fetch('/api/logout', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
            });
            if (!response.ok) throw new Error();
            signIn();
        } catch {
            button.disabled = false;
            button.textContent = 'Retry sign out';
        }
    });
})();
