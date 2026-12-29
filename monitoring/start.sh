set -eu
node -e 'require("dotenv").config({quiet:true});if(!process.env.GRAFANA_PASSWORD||process.env.GRAFANA_PASSWORD.length<20||process.env.GRAFANA_PASSWORD.startsWith("replace_"))throw Error("Set GRAFANA_PASSWORD in .env")'
export DOCKER_BUILDKIT=0
for service in prometheus grafana; do
  docker --context colima-deployforge build -t deployforge-$service:local monitoring/$service
done
docker-compose --context colima-deployforge -p deployforge --profile monitoring up -d prometheus grafana
