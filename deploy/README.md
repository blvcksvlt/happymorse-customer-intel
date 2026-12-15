# Production deployment

Happy Morse runs as two Next.js containers behind Caddy, with PostgreSQL and pgvector on the same VPS. Only ports 80 and 443 are published by Docker; the application and database remain on the private Compose network.

## Server preparation

Copy the environment template and restrict access before entering secrets:

```bash
cp deploy/production.env.example .env.production
chmod 600 .env.production
```

Keep a 2 GB swap file as headroom; it is also what makes building on the server possible:

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## Images

GitHub builds the production images on every push to `main` (`.github/workflows/production-images.yml`) and publishes them to GitHub Container Registry as `ghcr.io/blvcksvlt/happymorse-web`, `-die-console` and `-migrate`. The VPS only pulls them, so it never needs the memory or swap that a Next.js build takes.

One-time setup:

1. In the GitHub repository, open **Settings → Secrets and variables → Actions → Variables** and add `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` with the production values. They are compiled into the browser code.
2. If the packages are private, create a GitHub personal access token (classic) with only `read:packages` and log the VPS in once:

```bash
docker login ghcr.io -u blvcksvlt
```

Every image is also tagged with its commit SHA. To roll back, set `IMAGE_TAG=<commit-sha>` in `.env.production` and run the update commands again.

## Start and update

Every Compose command must receive the production environment file. Wait for the GitHub workflow to finish, then:

```bash
git pull --ff-only
docker compose --env-file .env.production -f compose.production.yml --profile tools pull migrate web die-console
docker compose --env-file .env.production -f compose.production.yml --profile tools run --rm migrate
docker compose --env-file .env.production -f compose.production.yml up -d --remove-orphans web die-console caddy
docker image prune -f
```

Follow logs without printing the environment file:

```bash
docker compose --env-file .env.production -f compose.production.yml logs --tail=100 -f web die-console caddy
```

To build on the server instead (for example when GitHub Actions is unavailable), replace the `pull` command with `build`. That needs about 4 GB of memory including swap.

## Database backup

Hostinger's weekly VPS snapshot is not a sufficient database backup. Schedule an encrypted daily `pg_dump` to storage outside this VPS before accepting customer data.

