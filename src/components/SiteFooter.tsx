/** Shown at the bottom of every page. The year is always the current one. */
function SiteFooter() {
  return <footer className="site-footer">MWP © {new Date().getFullYear()}</footer>;
}

export default SiteFooter;
