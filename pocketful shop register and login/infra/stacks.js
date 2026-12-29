// The AWS setup for accounts.haoran.cloud. Two stacks, because CloudFront's certificate must be made in us-east-1:
//   BackendStack (ap-southeast-2): the database table, the Lambda function, and the API.
//   FrontStack   (us-east-1):      the certificate, the S3 bucket with the pages, CloudFront, and the DNS record.
const path = require('node:path');
const cdk = require('aws-cdk-lib');
const dynamodb = require('aws-cdk-lib/aws-dynamodb');
const lambda = require('aws-cdk-lib/aws-lambda');
const nodejs = require('aws-cdk-lib/aws-lambda-nodejs');
const apigw = require('aws-cdk-lib/aws-apigatewayv2');
const integrations = require('aws-cdk-lib/aws-apigatewayv2-integrations');
const s3 = require('aws-cdk-lib/aws-s3');
const cloudfront = require('aws-cdk-lib/aws-cloudfront');
const origins = require('aws-cdk-lib/aws-cloudfront-origins');
const acm = require('aws-cdk-lib/aws-certificatemanager');
const route53 = require('aws-cdk-lib/aws-route53');
const targets = require('aws-cdk-lib/aws-route53-targets');
const s3deploy = require('aws-cdk-lib/aws-s3-deployment');

const DOMAIN = 'accounts.haoran.cloud';
const ZONE = { hostedZoneId: 'Z5UXKBB5IU578', zoneName: 'haoran.cloud' };
const SHOP_URL = 'https://virchace.haoran.cloud/';
const ROOT = path.join(__dirname, '..');

// Clean web addresses (/login) point at the real files; "/" sends people to the shop.
const REWRITE = `function handler(event) {
  var request = event.request;
  var pages = { '/login': '/account/login.html', '/register': '/account/register.html', '/forgot': '/account/forgot.html', '/reset': '/account/reset.html', '/admin': '/admin.html' };
  if (request.uri === '/') return { statusCode: 302, statusDescription: 'Found', headers: { location: { value: '${SHOP_URL}' } } };
  if (pages[request.uri]) request.uri = pages[request.uri];
  return request;
}`;

class BackendStack extends cdk.Stack {
  constructor(scope, id, props) {
    super(scope, id, props);
    const table = new dynamodb.Table(this, 'Table', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy: cdk.RemovalPolicy.RETAIN // accounts and orders must survive a redeploy
    });
    const fn = new nodejs.NodejsFunction(this, 'Api', {
      entry: path.join(ROOT, 'lambda.js'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512, // password hashing (scrypt) needs about 128 MB on its own
      timeout: cdk.Duration.seconds(10),
      environment: { TABLE_NAME: table.tableName, PUBLIC_ORIGIN: `https://${DOMAIN}` },
      bundling: { minify: true, sourceMap: false }
    });
    table.grantReadWriteData(fn);
    const api = new apigw.HttpApi(this, 'HttpApi', {
      defaultIntegration: new integrations.HttpLambdaIntegration('ApiIntegration', fn)
    });
    this.apiEndpoint = api.apiEndpoint;
    new cdk.CfnOutput(this, 'TableName', { value: table.tableName });
  }
}

class FrontStack extends cdk.Stack {
  constructor(scope, id, props) {
    super(scope, id, props);
    const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', ZONE);
    const cert = new acm.Certificate(this, 'Cert', { domainName: DOMAIN, validation: acm.CertificateValidation.fromDns(zone) });
    const site = new s3.Bucket(this, 'Site', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN
    });
    // The API endpoint looks like https://<id>.execute-api.<region>.amazonaws.com; CloudFront needs just the host.
    const apiHost = cdk.Fn.select(2, cdk.Fn.split('/', props.apiEndpoint));
    const apiOrigin = new origins.HttpOrigin(apiHost, { protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY });
    const apiBehaviour = {
      origin: apiOrigin,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER
    };
    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      domainNames: [DOMAIN],
      certificate: cert,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(site),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        functionAssociations: [{
          function: new cloudfront.Function(this, 'CleanUrls', { code: cloudfront.FunctionCode.fromInline(REWRITE), runtime: cloudfront.FunctionRuntime.JS_2_0 }),
          eventType: cloudfront.FunctionEventType.VIEWER_REQUEST
        }]
      },
      additionalBehaviors: { '/api/*': apiBehaviour, '/products.json': apiBehaviour }
    });
    new s3deploy.BucketDeployment(this, 'Pages', {
      sources: [s3deploy.Source.asset(path.join(ROOT, 'site'))],
      destinationBucket: site,
      distribution,
      distributionPaths: ['/*']
    });
    const record = { zone, recordName: 'accounts', target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)) };
    new route53.ARecord(this, 'Alias', record);
    new route53.AaaaRecord(this, 'AliasV6', record);
  }
}

module.exports = { BackendStack, FrontStack };
