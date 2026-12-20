(function () {
  var d = document;

  // The header, mobile menu and footer year are handled in components.js,
  // because the header is loaded after this script runs.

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
