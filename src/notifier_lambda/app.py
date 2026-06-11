import json
import logging
import os

import requests

logger = logging.getLogger()
logger.setLevel(logging.INFO)

SLACK_WEBHOOK_URL = os.environ["SLACK_WEBHOOK_URL"]


def lambda_handler(event, context):
    """Forward SNS error notifications to a Slack channel."""
    for record in event.get("Records", []):
        message = record["Sns"]["Message"]
        subject = record["Sns"].get("Subject", "Order Pipeline Error")

        payload = {
            "content": f"**{subject}**\n```{message}```",         ### For Discord messages
            # "text": f"*{subject}*\n```{message}```",  ### For Slack messages
        }

        response = requests.post(
            SLACK_WEBHOOK_URL,
            data=json.dumps(payload),
            headers={"Content-Type": "application/json"},
        )

        if response.status_code != 200:
            logger.error(
                "Failed to send Slack notification: %s %s",
                response.status_code,
                response.text,
            )
        else:
            logger.info("Slack notification sent successfully.")
