/* Falling snow for The Farmers Oak.
   Runs from 1 December to 6 January each year and switches itself off afterwards.
   Add data-snow="60" to a section for 60 flakes, and data-drift for a snowdrift
   along its bottom edge (data-drift="#fff" sets the colour of the section below).
   To turn it off completely, set SNOW_ENABLED to false. */
(function () {
  'use strict';

  var SNOW_ENABLED = true;

  function inSeason(date) {
    var month = date.getMonth() + 1;
    return month === 12 || (month === 1 && date.getDate() <= 6);
  }

  if (!SNOW_ENABLED || !inSeason(new Date())) return;

  var small = window.matchMedia('(max-width: 760px)').matches;

  document.querySelectorAll('[data-snow]').forEach(function (section) {
    var layer = document.createElement('div');
    layer.className = 'snow';
    layer.setAttribute('aria-hidden', 'true');

    var count = Number(section.dataset.snow) || 40;
    if (small) count = Math.round(count / 2);

    for (var i = 0; i < count; i++) {
      var near = Math.random();                       // 0 = far away, 1 = close
      var size = Math.round(4 + near * near * 11);
      var duration = 22 - near * 11 + Math.random() * 4;
      var flake = document.createElement('div');
      flake.className = 'flake';
      flake.style.left = Math.random() * 99 + '%';
      flake.style.width = size + 'px';
      flake.style.backgroundSize = size + 'px ' + size + 'px';
      flake.style.opacity = 0.55 + near * 0.4;
      flake.style.transform = 'translateY(' + Math.random() * 94 + '%)';
      flake.style.animationDuration = duration + 's';
      flake.style.animationDelay = -Math.random() * duration + 's';
      layer.appendChild(flake);
    }
    section.appendChild(layer);

    if (section.dataset.drift) {
      var ns = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('class', 'drift');
      svg.setAttribute('viewBox', '0 0 1440 60');
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('aria-hidden', 'true');
      var path = document.createElementNS(ns, 'path');
      path.setAttribute('d', 'M0 34Q130 6 300 26T620 28T930 18T1200 30T1440 16V60H0Z');
      path.setAttribute('fill', section.dataset.drift);
      svg.appendChild(path);
      section.appendChild(svg);
    }
  });
})();
