import logging
import json
import os
import time
from decimal import Decimal
from typing import Any

import boto3

logger = logging.getLogger()

TABLE_NAME = os.environ['TABLE_NAME']
TTL_SECONDS = 24 * 60 * 60  # 24 hours

def save_to_db(records: list[dict[str, Any]]):
    """Save records to the table.

    Parameters
    ----------
    records: list[dict[str, Any]]
        The data to save to Table.
    """
    # API Gateway delivers event['body'] as a JSON string; parse it here
    # so save_to_db works whether called directly or via the handler.
    if isinstance(records, str):
        records = json.loads(records)

    # DynamoDB does not support float — deserialise with Decimal for all numbers
    records = json.loads(json.dumps(records), parse_float=Decimal)

    expires_at = int(time.time()) + TTL_SECONDS
    table = boto3.resource("dynamodb", region_name="eu-west-1").Table(TABLE_NAME)

    with table.batch_writer() as batch:
        for record in records:
            item = {**record, "expires_at": expires_at}
            batch.put_item(Item=item)

    logger.info("Records are successfully saved to the DB table %s.", TABLE_NAME)


def lambda_handler(event, context):
    """Process POST request to the API."""
    logger.info(
        'Received %s request to %s endpoint',
        event["httpMethod"],
        event["path"])

    if (orders := event['body']) is not None:
        logger.info("Orders received: %s.", orders)
        save_to_db(records=orders)

        return {
            "isBase64Encoded": False,
            "statusCode": 201,
            "headers": {
                "Content-Type": "application/json"
            },
            "body": ""
        }

    return {
        "isBase64Encoded": False,
        "statusCode": 400,
        "headers": {
            "Content-Type": "application/json"
        },
        "body": json.dumps({"errorMessage": "Request body is empty"})
    }
