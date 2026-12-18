#import <CoreMotion/CoreMotion.h>
#import <React/RCTBridgeModule.h>

@interface RunCadence : NSObject <RCTBridgeModule>
@property(nonatomic, strong) CMPedometer *pedometer;
@property(nonatomic, strong, nullable) NSNumber *stepsPerMinute;
@property(nonatomic, strong, nullable) NSDate *sampleDate;
@end

@implementation RunCadence

RCT_EXPORT_MODULE()

- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

RCT_EXPORT_METHOD(start)
{
  if (self.pedometer || ![CMPedometer isCadenceAvailable] ||
      CMPedometer.authorizationStatus == CMAuthorizationStatusDenied ||
      CMPedometer.authorizationStatus == CMAuthorizationStatusRestricted) {
    return;
  }

  CMPedometer *pedometer = [CMPedometer new];
  self.pedometer = pedometer;
  __weak typeof(self) weakSelf = self;
  __weak CMPedometer *weakPedometer = pedometer;
  [pedometer startPedometerUpdatesFromDate:[NSDate date] withHandler:^(CMPedometerData *data, NSError *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
      RunCadence *module = weakSelf;
      CMPedometer *source = weakPedometer;
      if (!module || !source || module.pedometer != source) return;
      double cadence = data.currentCadence.doubleValue;
      module.stepsPerMinute = !error && cadence > 0 ? @(cadence * 60) : nil;
      module.sampleDate = data.endDate;
    });
  }];
}

RCT_EXPORT_METHOD(stop)
{
  [self.pedometer stopPedometerUpdates];
  self.pedometer = nil;
  self.stepsPerMinute = nil;
  self.sampleDate = nil;
}

RCT_EXPORT_METHOD(current:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)
{
  resolve(self.sampleDate && -[self.sampleDate timeIntervalSinceNow] <= 10
    ? self.stepsPerMinute : nil);
}

@end
