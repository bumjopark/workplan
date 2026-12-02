"""Browser routes and response headers for the self-hosted server."""

# Browser routes that serve index.html; a trailing slash redirects to the bare path.
APP_ROUTE = r'(?:demo|app|login|(?:workspace|s|d)/[^/]+)'
ROBOTS_TXT = 'User-agent: *\nDisallow: /\n'
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
}
