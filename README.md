# Moghayerat (میز حساب)

Product overview: [docs/PRODUCT.md](docs/PRODUCT.md).

Initial source snapshot for the reconciliation service. This is not a production deployment.

- Serve only the contents of public/ as the subdomain document root.
- Keep accounting-private/ outside every public web root. The PHP handlers accept BCSRP_PRIVATE_DIR, otherwise they look for accounting-private beside the public document root.
- The production config, administrator override, provider credentials, master key, databases, logs and deployment-specific PHP settings are deliberately excluded. Production must continue to use securely provisioned originals; development needs separate non-production settings and synthetic data.
- Optional server dependencies (the proxy executable and licensed IP lookup data) are not checked in. Do not copy or replace them from this tree when deploying.
- The imported Apache rules include legacy formula-host rules because the original file was on the reconciliation host. This repository does not replace the standalone formula site's deployment.
- No deployment hook is enabled. Verify login, usage reporting and provider calls in an isolated test configuration before publishing.
