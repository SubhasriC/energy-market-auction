import json
import os
import requests  # Keep it
from typing import Any
import datetime as dt

import boto3

LOG_BUCKET = os.environ['LOG_BUCKET']

def save_to_s3(data: dict[str, Any], filename: str):
    """Save data to the s3 bucket.

    Parameters
    ----------
    data: dict[str, Any]
        The data to save to s3 bucket.
    filename: str
        The full object name for the file.
    """
    s3_client = boto3.client("s3", region_name="eu-west-1")
    presigned_url = s3_client.generate_presigned_url(
        ClientMethod="put_object",
        Params={
            "Bucket": LOG_BUCKET,
            "Key": filename,
            "ContentType": "application/json",
        },
        ExpiresIn=int(os.environ.get('PRESIGNED_URL_EXPIRY_SECONDS', '60')),
    )

    response = requests.put(
        presigned_url,
        data=json.dumps(data),
        headers={"Content-Type": "application/json"},
    )
    response.raise_for_status()


def lambda_handler(event, context):
    """Process order result."""
    if event["status"] == "rejected":
        raise ValueError("Order status is rejected!")
    save_to_s3(data=event, filename=f"orders/order_{dt.datetime.now(dt.timezone.utc).isoformat()}")
