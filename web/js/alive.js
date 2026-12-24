/**
 * Boot watchdog.
 *
 * A classic script, on purpose: it must keep working when the module graph does
 * not — a syntax error, a blocked request or a browser that refuses modules all
 * leave the page blank with nothing on the server to explain it.
 *
 * It reports what happened to the server and, if the app never renders, shows a
 * readable panel instead of leaving an empty screen.
 */
(function () {
  var BUILD = '';
  try {
    var meta = document.querySelector('meta[name="app-build"]');
    BUILD = (meta && meta.getAttribute('content')) || '';
  } catch (error) {
    BUILD = '';
  }

  var lastProblem = '';

  function describe(value) {
    if (!value) return '';
    if (value.message) return String(value.message);
    if (value.reason && value.reason.message) return String(value.reason.message);
    if (value.reason) return String(value.reason);
    return String(value);
  }

  function report(kind, detail) {
    var body = { kind: kind, build: BUILD, page: location.pathname };
    if (detail) {
      body.message = describe(detail);
      body.source = detail.source || detail.filename || '';
      body.line = detail.line || detail.lineno;
      body.column = detail.column || detail.colno;
    }
    // An image request is the most permissive channel a browser offers: no CORS,
    // no preflight, no beacon queue, and allowed by our own CSP img-src.
    try {
      var query = [];
      Object.keys(body).forEach(function (key) {
        var value = body[key];
        if (value === undefined || value === null || value === '') return;
        query.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value).slice(0, 300)));
      });
      var image = new Image();
      image.src = '/api/client-log/report?' + query.join('&');
    } catch (error) {
      /* reporting must never be the thing that breaks the page */
    }
  }

  function showFailure(detail) {
    var main = document.getElementById('main');
    if (!main || main.querySelector('.boot-failure')) return;

    var panel = document.createElement('div');
    panel.className = 'boot-failure';

    var eyebrow = document.createElement('p');
    eyebrow.className = 'boot-failure__eyebrow';
    eyebrow.textContent = 'Page did not start';

    var title = document.createElement('h1');
    title.textContent = 'This page could not load.';

    var text = document.createElement('p');
    text.textContent =
      'The site was reached, but its scripts did not run. Reloading usually fixes it; ' +
      'if it does not, the details below are worth sending on.';

    panel.appendChild(eyebrow);
    panel.appendChild(title);
    panel.appendChild(text);

    if (detail) {
      var pre = document.createElement('pre');
      pre.className = 'boot-failure__detail';
      pre.textContent = detail;
      panel.appendChild(pre);
    }

    var actions = document.createElement('div');
    actions.className = 'boot-failure__actions';

    var reload = document.createElement('button');
    reload.type = 'button';
    reload.className = 'btn btn--gold';
    reload.textContent = 'Reload';
    reload.addEventListener('click', function () {
      location.reload();
    });

    var status = document.createElement('a');
    status.className = 'btn btn--ghost';
    status.href = '/status';
    status.textContent = 'Server status';

    actions.appendChild(reload);
    actions.appendChild(status);
    panel.appendChild(actions);

    var build = document.createElement('p');
    build.className = 'boot-failure__build';
    build.textContent = 'Build ' + (BUILD || 'dev');
    panel.appendChild(build);

    main.innerHTML = '';
    main.appendChild(panel);
  }

  window.addEventListener(
    'error',
    function (event) {
      var target = event && event.target;
      if (target && target !== window && (target.src || target.href)) {
        var url = target.src || target.href;
        lastProblem = 'Could not load ' + url;
        report('resource', { message: lastProblem, source: url });
        return;
      }
      lastProblem = describe(event) || 'Unknown script error';
      if (event && event.filename) {
        lastProblem += ' (' + event.filename + ':' + (event.lineno || 0) + ':' + (event.colno || 0) + ')';
      }
      report('error', event);
    },
    true,
  );

  window.addEventListener('unhandledrejection', function (event) {
    lastProblem = 'Unhandled promise rejection: ' + describe(event);
    report('rejection', event);
  });

  function hasContent(element) {
    if (!element) return false;
    for (var index = 0; index < element.children.length; index += 1) {
      var child = element.children[index];
      if (!child.classList || !child.classList.contains('boot-placeholder')) return true;
    }
    return false;
  }

  function checkRendered() {
    var rendered = hasContent(document.getElementById('site-header')) || hasContent(document.getElementById('main'));
    if (rendered) return;
    report('blank', lastProblem ? { message: lastProblem } : null);
    showFailure(lastProblem);
  }

  function start() {
    report('boot');
    setTimeout(checkRendered, 6000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
