// Keep browser-only menus and inspector shortcuts out of the desktop UI.
document.addEventListener('contextmenu', (event) => event.preventDefault(), true)
document.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase()
  const inspectorShortcut = (event.ctrlKey && event.shiftKey && ['i', 'j', 'c'].includes(key)) ||
    (event.metaKey && event.altKey && ['i', 'j', 'c'].includes(key))
  if (key === 'f12' || inspectorShortcut) event.preventDefault()
}, true)
