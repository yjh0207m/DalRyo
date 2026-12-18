#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(RunLiveActivity, NSObject)
RCT_EXTERN_METHOD(update:(NSString *)sessionKey
                  updatedAtMs:(double)updatedAtMs
                  distanceKm:(double)distanceKm
                  cadenceSpm:(double)cadenceSpm
                  paceSec:(double)paceSec
                  paused:(BOOL)paused)
RCT_EXTERN_METHOD(end:(NSString *)sessionKey)
@end
