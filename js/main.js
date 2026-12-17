(function () {
  var d = document;

  // The header, mobile menu and footer year are handled in components.js,
  // because the header is loaded after this script runs.

  var hero = d.querySelector('.hero');

  if (hero) {
    var slides = hero.querySelectorAll('.slide');
    var dots = hero.querySelectorAll('.dots button');
    var cur = 0;
    var timer;

    var show = function (i) {
      if (!slides.length) return;

      cur = (i + slides.length) % slides.length;

      slides.forEach(function (slide, n) {
        slide.classList.toggle('on', n === cur);
      });

      dots.forEach(function (dot, n) {
        dot.setAttribute('aria-current', n === cur ? 'true' : 'false');
      });
    };

    var stop = function () {
      clearInterval(timer);
    };

    var play = function () {
      stop();

      if (
        slides.length > 1 &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        timer = setInterval(function () {
          show(cur + 1);
        }, 6500);
      }
    };

    var prev = hero.querySelector('.prev');
    var next = hero.querySelector('.next');

    if (prev) {
      prev.addEventListener('click', function () {
        show(cur - 1);
        play();
      });
    }

    if (next) {
      next.addEventListener('click', function () {
        show(cur + 1);
        play();
      });
    }

    dots.forEach(function (dot, n) {
      dot.addEventListener('click', function () {
        show(n);
        play();
      });
    });

    hero.addEventListener('mouseenter', stop);
    hero.addEventListener('mouseleave', play);
    hero.addEventListener('focusin', stop);
    hero.addEventListener('focusout', play);

    // Swipe left/right to change slides on phones.
    var touchX = null;

    hero.addEventListener('touchstart', function (e) {
      touchX = e.touches[0].clientX;
      stop();
    }, { passive: true });

    hero.addEventListener('touchend', function (e) {
      if (touchX === null) return;
      var dx = e.changedTouches[0].clientX - touchX;
      touchX = null;
      if (Math.abs(dx) > 50) show(dx < 0 ? cur + 1 : cur - 1);
      play();
    }, { passive: true });

    play();
  }

  var share = d.getElementById('share');

  if (share && navigator.share) {
    share.hidden = false;

    share.addEventListener('click', function () {
      navigator.share({
        title: d.title,
        url: location.href
      }).catch(function () {});
    });
  }
})();
