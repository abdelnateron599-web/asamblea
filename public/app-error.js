(() => {
  const showError = (message) => {
    const element = document.getElementById('global-error');
    if (!element) return;
    element.hidden = false;
    element.textContent = message;
  };

  window.addEventListener('error', (event) => {
    showError(`No se pudo cargar la aplicación. Recarga la página. (${event.message})`);
  });

  window.addEventListener('unhandledrejection', () => {
    showError('Hubo un problema de conexión. Recarga la página o inténtalo de nuevo.');
  });
})();
