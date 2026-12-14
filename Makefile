# Japanese Study App — run `make help` for the list of commands.

APP_PORT  ?= 8080
MAIL_PORT ?= 8025
IMAGE     ?= japanese-study-app

# Apple `container` resource names (it has no compose, so the Makefile wires
# the three containers together itself).
AC_NET    := $(IMAGE)-net
AC_VOLUME := $(IMAGE)-mongo
AC_LOGS   := $(IMAGE)-logs
AC_MONGO  := $(IMAGE)-mongo
AC_MAIL   := $(IMAGE)-mail
AC_APP    := $(IMAGE)-app

MONGO_IMAGE   := mongo:8.0
MAILPIT_IMAGE := axllent/mailpit:v1.32.0

# First IPv4 address of a container (Apple `container` has no name-based DNS
# between containers unless `sudo container system dns create` was run).
ac_ip = $$(container inspect $(1) | grep -oE '"(ipv4)?[aA]ddress" *: *"[0-9.]+' | head -1 | grep -oE '[0-9.]+$$')

.DEFAULT_GOAL := help
.PHONY: help setup install dev dev-api dev-web build start lint typecheck check \
        check-mail audit-tail db-start db-stop db-shell clean \
        docker-build docker-up docker-down docker-logs docker-audit docker-ps docker-shell docker-clean \
        container-system container-build container-up container-down container-logs \
        container-audit container-ps container-clean

help: ## Show this help
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z_-]+:.*## / {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2} /^## / {printf "\n\033[1m%s\033[0m\n", substr($$0, 4)}' $(MAKEFILE_LIST)

## Local development

setup: install .env ## First-time setup: install packages and create .env

install: ## Install npm packages
	npm ci

.env:
	@sed "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$$(openssl rand -base64 32)|" .env.example > .env
	@chmod 600 .env
	@echo "Created .env with a fresh BETTER_AUTH_SECRET — fill in INITIAL_ADMIN_* and ADMIN_EMAILS."

dev: .env ## Run the API + web app with hot reload (http://localhost:5173)
	npm run dev

dev-api: .env ## Run only the API server
	npm run dev:api

dev-web: ## Run only the Vite web app
	npm run dev:web

build: ## Type-check and build the web app into dist/
	npm run build

start: build ## Run the production server locally (needs SMTP_URL)
	npm start

lint: ## Lint with oxlint
	npm run lint

typecheck: ## Type-check app and server
	npx tsc -b

check: lint typecheck build ## Lint, type-check and build

check-mail: ## Test the SMTP_URL login in .env (sends nothing)
	@node scripts/check-mail.mjs

db-start: ## Start the local MongoDB (Homebrew)
	brew services start mongodb-community

db-stop: ## Stop the local MongoDB (Homebrew)
	brew services stop mongodb-community

audit-tail: ## Show the 20 newest audit entries (local database)
	mongosh japanese-study-app --quiet --eval 'db.audit_log.find().sort({ _id: -1 }).limit(20)'

db-shell: ## Open a MongoDB shell on the app database
	mongosh japanese-study-app

clean: ## Remove build output
	rm -rf dist node_modules/.tmp

## Docker (also works with OrbStack)

docker-build: ## Build the app image
	docker compose build

docker-up: .env ## Start app + MongoDB + Mailpit (app :8080, mail :8025 by default)
	APP_PORT=$(APP_PORT) MAIL_PORT=$(MAIL_PORT) docker compose up -d --build
	@echo "App:   http://localhost:$(APP_PORT)"
	@echo "Email: http://localhost:$(MAIL_PORT)  (confirmation links land here)"

docker-down: ## Stop the containers (data is kept)
	docker compose down

docker-logs: ## Follow the app logs
	docker compose logs -f app

docker-ps: ## List the containers
	docker compose ps

docker-audit: ## Show the 20 newest audit entries
	docker compose exec mongo mongosh japanese-study-app --quiet --eval 'db.audit_log.find().sort({ _id: -1 }).limit(20)'

docker-shell: ## Open a shell in the app container
	docker compose exec app sh

docker-clean: ## Stop and DELETE the containers and the MongoDB and audit log volumes
	docker compose down -v

## Apple container (macOS 26+)

container-system: ## Start Apple's container services (first time may ask to install a kernel)
	container system start

container-build: ## Build the app image
	container build --tag $(IMAGE):latest .

container-up: .env container-build ## Start app + MongoDB + Mailpit (app :8080, mail :8025 by default)
	@container network inspect $(AC_NET) >/dev/null 2>&1 || container network create $(AC_NET)
	@container volume inspect $(AC_VOLUME) >/dev/null 2>&1 || container volume create $(AC_VOLUME)
	@container volume inspect $(AC_LOGS) >/dev/null 2>&1 || container volume create $(AC_LOGS)
	@container inspect $(AC_MONGO) >/dev/null 2>&1 || \
		container run -d --name $(AC_MONGO) --network $(AC_NET) -v $(AC_VOLUME):/data/db $(MONGO_IMAGE)
	@container inspect $(AC_MAIL) >/dev/null 2>&1 || \
		container run -d --name $(AC_MAIL) --network $(AC_NET) -p $(MAIL_PORT):8025 $(MAILPIT_IMAGE)
	@echo "Waiting for MongoDB…"
	@for i in $$(seq 1 30); do \
		container exec $(AC_MONGO) mongosh --quiet --eval 'db.runCommand({ ping: 1 })' >/dev/null 2>&1 && break; \
		sleep 1; \
	done
	@container rm -f $(AC_APP) >/dev/null 2>&1 || true
	container run -d --name $(AC_APP) --network $(AC_NET) -p $(APP_PORT):3001 \
		--env-file .env \
		-e NODE_ENV=production \
		-e PORT=3001 \
		-e APP_URL=http://localhost:$(APP_PORT) \
		-e MONGODB_URI=mongodb://$(call ac_ip,$(AC_MONGO)):27017/japanese-study-app \
		-e SMTP_URL=$${DOCKER_SMTP_URL:-smtp://$(call ac_ip,$(AC_MAIL)):1025} \
		-v "$(CURDIR)/data:/app/data:ro" \
		-v $(AC_LOGS):/app/logs \
		$(IMAGE):latest
	@echo "App:   http://localhost:$(APP_PORT)"
	@echo "Email: http://localhost:$(MAIL_PORT)  (confirmation links land here)"

container-down: ## Stop and remove the containers (data volume is kept)
	-container rm -f $(AC_APP) $(AC_MAIL) $(AC_MONGO)

container-logs: ## Follow the app logs
	container logs -f $(AC_APP)

container-audit: ## Show the 20 newest audit entries
	container exec $(AC_MONGO) mongosh japanese-study-app --quiet --eval 'db.audit_log.find().sort({ _id: -1 }).limit(20)'

container-ps: ## List running containers
	container ls

container-clean: container-down ## Remove containers, network AND the MongoDB and audit log volumes
	-container volume rm $(AC_VOLUME) $(AC_LOGS)
	-container network rm $(AC_NET)
