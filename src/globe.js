// The globe view: a second view of the same session, in a frame over the city (globe/, served
// at cyberdeck://globe/). M opens it; M or Esc in the globe comes back. The city stops drawing
// while the globe is up, but keeps gathering, and every 2 seconds sends the globe a plain copy of
// what its floor map shows: you, each timed host at its server's city, each program's live
// connection, the undersea cables and the internet exchanges, and the downtown companies at their
// head offices with their logo badges and how much of your traffic reached them. Nothing else
// crosses over.
const ORIGIN = 'cyberdeck://globe';

export function createGlobe({ net, streetMaps, glitch, onShow, onOpen, onClose }) {
  const frame = document.getElementById('globe');
  let open = false;
  let loaded = false; // the frame has asked for its data
  let lastSent = '';
  let timer = null;
  let badges = 0; // logo badges the globe has (the city fetches the logos as it builds downtown)
  const sendCompanies = () => {
    const companies = net.globeCompanies();
    const n = companies.filter((c) => c.badge).length;
    if (n > badges) (badges = n), send({ type: 'companies', companies });
  };

  const send = (m) => frame.contentWindow?.postMessage(m, ORIGIN);
  const sendData = () => {
    if (!loaded) return;
    const snap = net.globeSnapshot();
    const json = JSON.stringify(snap);
    if (json === lastSent) return;
    lastSent = json;
    send({ type: 'data', snap });
  };

  addEventListener('message', (e) => {
    if (e.source !== frame.contentWindow || e.origin !== ORIGIN || !e.data || typeof e.data !== 'object') return;
    const m = e.data;
    if (m.type === 'hello') {
      loaded = true;
      lastSent = '';
      const infra = net.globeInfra();
      badges = infra.companies.filter((c) => c.badge).length;
      send({ type: 'init', streetMaps: streetMaps(), glitch: glitch(), infra });
      sendData();
      if (open) send({ type: 'shown', glitch: glitch() });
    } else if (m.type === 'close') hide();
    else if (m.type === 'show' && typeof m.host === 'string') {
      hide();
      onShow(m.host);
    }
  });

  function show() {
    if (open) return;
    open = true;
    if (!frame.src) frame.src = `${ORIGIN}/`; // loaded the first time it's opened, and kept
    frame.hidden = false;
    document.body.classList.add('globe-open');
    onOpen();
    frame.focus();
    if (loaded) send({ type: 'shown', glitch: glitch() }), sendCompanies();
    sendData();
    timer = setInterval(sendData, 2000);
  }
  function hide() {
    if (!open) return;
    open = false;
    clearInterval(timer);
    frame.hidden = true;
    document.body.classList.remove('globe-open');
    if (loaded) send({ type: 'hidden' });
    onClose();
  }
  // GLOBE STREET MAPS switched: the globe starts again with or without the tile server (its
  // address allows that server only while the switch is on)
  function streetMapsChanged() {
    if (!frame.src) return;
    loaded = false;
    frame.src = `${ORIGIN}/?r=${Date.now()}`;
  }
  return {
    get open() {
      return open;
    },
    show,
    hide,
    toggle: () => (open ? hide() : show()),
    streetMapsChanged,
  };
}
