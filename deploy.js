var ghpages = require('gh-pages');

ghpages.publish('dist', function(err) {
  if (err) {
    console.error('Deploy failed:', err);
    process.exit(1);
  }
  console.log('Deployed dist/ to gh-pages.');
});
