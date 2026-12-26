#!/usr/bin/env bash
# Creates the Amazon Cognito user pool that Quantum LMS signs people in with, and lets the server manage it.
# Run it in AWS CloudShell (or any shell signed in to the account) in the server's region:
#   bash cognito-setup.sh [ec2-instance-id]
# Without an instance id only the pool is made, and you attach a role to the server yourself.
# Safe to run again: whatever exists already is kept. It prints the settings for deploy/.env at the end.
set -euo pipefail
export AWS_PAGER="" AWS_REGION="${AWS_REGION:-ap-south-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
NAME=quantum-lms
ROLE=quantum-lms-server
INSTANCE="${1:-}"

echo "Account $(aws sts get-caller-identity --query Account --output text), region $AWS_REGION"

# People sign in with a username, so one email can belong to several accounts. The API checks new passwords people
# type at 8+ characters; the pool allows 6 so a shorter starting password works. Starting passwords last 30 days.
POOL=$(aws cognito-idp list-user-pools --max-results 60 --query "UserPools[?Name=='$NAME'].Id | [0]" --output text)
if [ "$POOL" = None ]; then
  POOL=$(aws cognito-idp create-user-pool --pool-name "$NAME" \
    --username-configuration CaseSensitive=false --auto-verified-attributes email --deletion-protection ACTIVE \
    --policies 'PasswordPolicy={MinimumLength=6,RequireUppercase=false,RequireLowercase=false,RequireNumbers=false,RequireSymbols=false,TemporaryPasswordValidityDays=30}' \
    --account-recovery-setting 'RecoveryMechanisms=[{Priority=1,Name=verified_email}]' \
    --admin-create-user-config AllowAdminCreateUserOnly=false \
    --verification-message-template 'DefaultEmailOption=CONFIRM_WITH_CODE,EmailSubject=Your Quantum School of AI code,EmailMessage=Your Quantum School of AI code is {####}' \
    --query UserPool.Id --output text)
fi

CLIENT=$(aws cognito-idp list-user-pool-clients --user-pool-id "$POOL" --max-results 60 --query "UserPoolClients[?ClientName=='web'].ClientId | [0]" --output text)
if [ "$CLIENT" = None ]; then
  CLIENT=$(aws cognito-idp create-user-pool-client --user-pool-id "$POOL" --client-name web --no-generate-secret \
    --explicit-auth-flows ALLOW_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH --prevent-user-existence-errors ENABLED --enable-token-revocation \
    --access-token-validity 60 --id-token-validity 60 --refresh-token-validity 30 --token-validity-units AccessToken=minutes,IdToken=minutes,RefreshToken=days \
    --read-attributes email email_verified name --write-attributes email name --query UserPoolClient.ClientId --output text)
fi

# One group per role; the API puts people in them.
for GROUP in super-admins admins support evaluators teachers students; do
  aws cognito-idp get-group --user-pool-id "$POOL" --group-name "$GROUP" >/dev/null 2>&1 ||
    aws cognito-idp create-group --user-pool-id "$POOL" --group-name "$GROUP" >/dev/null
done

if [ -n "$INSTANCE" ]; then
# The server's role: only the calls the API makes, and only on this pool. No access keys to store.
ARN=$(aws cognito-idp describe-user-pool --user-pool-id "$POOL" --query UserPool.Arn --output text)
aws iam get-role --role-name "$ROLE" >/dev/null 2>&1 || aws iam create-role --role-name "$ROLE" \
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
aws iam put-role-policy --role-name "$ROLE" --policy-name cognito --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Resource\":\"$ARN\",\"Action\":[
  \"cognito-idp:AdminCreateUser\",\"cognito-idp:AdminGetUser\",\"cognito-idp:AdminSetUserPassword\",\"cognito-idp:AdminAddUserToGroup\",
  \"cognito-idp:AdminEnableUser\",\"cognito-idp:AdminDisableUser\",\"cognito-idp:AdminUserGlobalSignOut\"]}]}"

  if ! aws iam get-instance-profile --instance-profile-name "$ROLE" >/dev/null 2>&1; then
    aws iam create-instance-profile --instance-profile-name "$ROLE" >/dev/null
    aws iam add-role-to-instance-profile --instance-profile-name "$ROLE" --role-name "$ROLE"
    sleep 15 # IAM needs a moment before EC2 sees a new profile.
  fi
  CURRENT=$(aws ec2 describe-iam-instance-profile-associations --filters "Name=instance-id,Values=$INSTANCE" "Name=state,Values=associated,associating" --query "IamInstanceProfileAssociations[0].IamInstanceProfile.Arn" --output text)
  if [ "$CURRENT" = None ]; then
    aws ec2 associate-iam-instance-profile --instance-id "$INSTANCE" --iam-instance-profile "Name=$ROLE" >/dev/null
  elif [ "${CURRENT##*/}" != "$ROLE" ]; then
    echo "The server already has the role ${CURRENT##*/}. Add the 'cognito' policy of $ROLE to it instead." >&2
    exit 1
  fi
  # The API runs in a container, one network hop further from the server's credentials.
  aws ec2 modify-instance-metadata-options --instance-id "$INSTANCE" --http-tokens required --http-put-response-hop-limit 2 >/dev/null
fi

cat <<OUT

Done. Put these in deploy/.env on the server:
COGNITO_REGION=$AWS_REGION
COGNITO_USER_POOL_ID=$POOL
COGNITO_CLIENT_ID=$CLIENT
OUT
