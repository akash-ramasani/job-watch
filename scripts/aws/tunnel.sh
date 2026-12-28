#!/bin/bash
# Open a private line from this machine to JobWatch's database on AWS, for the maintenance scripts:
#   scripts/aws/tunnel.sh            (leave it running; Ctrl-C closes it)
#   JOBWATCH_BACKEND=aws node scripts/stage-clock.mjs
# It goes through AWS Session Manager to the server and on to the database, which has no address on the
# internet. Needs the Session Manager plugin once:  brew install --cask session-manager-plugin
set -euo pipefail
PROFILE="${AWS_PROFILE:-nimesh}"; REGION="${AWS_REGION:-us-west-2}"; PORT="${JOBWATCH_DB_PORT:-15432}"
command -v session-manager-plugin >/dev/null || { echo "Install the plugin first: brew install --cask session-manager-plugin"; exit 1; }
SERVER=$(aws ec2 describe-instances --profile "$PROFILE" --region "$REGION" --filters Name=tag:Name,Values=jobwatch Name=instance-state-name,Values=running --query 'Reservations[0].Instances[0].InstanceId' --output text)
HOST=$(aws rds describe-db-instances --profile "$PROFILE" --region "$REGION" --db-instance-identifier jobwatch --query 'DBInstances[0].Endpoint.Address' --output text)
echo "JobWatch database on localhost:$PORT (through $SERVER). Ctrl-C to close."
exec aws ssm start-session --profile "$PROFILE" --region "$REGION" --target "$SERVER" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "host=$HOST,portNumber=5432,localPortNumber=$PORT"
