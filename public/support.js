(async () => {
  try {
    const response = await fetch('https://vishant.me/api/contacts', {
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(3000)
    });
    if (!response.ok) return;
    const { support } = await response.json();
    if (typeof support !== 'string' || support.length > 254 ||
        !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(support)) return;
    for (const link of document.querySelectorAll('[data-site-support]')) {
      link.href = 'mailto:' + support;
    }
  } catch { /* Keep the static link. */ }
})();
