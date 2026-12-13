// ios_tweaks/Spotify/NullAdSpotify.m
// NullAdSpotify.dylib — Custom Spotify iOS AdBlock Tweak
// Built for stock non-jailbroken iOS via Sideloadly — by Tran Thanh Dat

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <mach-o/dyld.h>
#import "../Common/NullAdSwizzle.h"
#import "../Common/NullAdNetGuard.h"

typedef id (*ObjKeyIMP)(id, SEL, id);

static IMP gOrigProductStateStringForKey = NULL;
static IMP gOrigCoreProductStateStringForKey = NULL;
static IMP gOrigProductStateImplStringForKey = NULL;
static IMP gOrigProductStateObjectForKey = NULL;
static IMP gOrigCoreProductStateObjectForKey = NULL;

static id NullAdOverrideProductStateValue(id key) {
    if (![key isKindOfClass:[NSString class]]) return nil;
    NSString *k = [(NSString *)key lowercaseString];
    if ([k isEqualToString:@"ads"] ||
        [k isEqualToString:@"audio-ads"] ||
        [k isEqualToString:@"video-ads"] ||
        [k isEqualToString:@"ad-use-adlogic"] ||
        [k isEqualToString:@"ad-formats-preroll-video"] ||
        [k isEqualToString:@"sponsored-context"]) {
        return @"0";
    }
    if ([k isEqualToString:@"hide-ads"] ||
        [k isEqualToString:@"disable-ads"] ||
        [k isEqualToString:@"nft-disabled"]) {
        return @"1";
    }
    return nil;
}

static id NullAdSwizzledPSStringForKey(id self, SEL _cmd, id key) {
    id forced = NullAdOverrideProductStateValue(key);
    if (forced) return forced;
    return ((ObjKeyIMP)gOrigProductStateStringForKey)(self, _cmd, key);
}

static id NullAdSwizzledCorePSStringForKey(id self, SEL _cmd, id key) {
    id forced = NullAdOverrideProductStateValue(key);
    if (forced) return forced;
    return ((ObjKeyIMP)gOrigCoreProductStateStringForKey)(self, _cmd, key);
}

static id NullAdSwizzledPSImplStringForKey(id self, SEL _cmd, id key) {
    id forced = NullAdOverrideProductStateValue(key);
    if (forced) return forced;
    return ((ObjKeyIMP)gOrigProductStateImplStringForKey)(self, _cmd, key);
}

static id NullAdSwizzledPSObjectForKey(id self, SEL _cmd, id key) {
    id forced = NullAdOverrideProductStateValue(key);
    if (forced) return forced;
    return ((ObjKeyIMP)gOrigProductStateObjectForKey)(self, _cmd, key);
}

static id NullAdSwizzledCorePSObjectForKey(id self, SEL _cmd, id key) {
    id forced = NullAdOverrideProductStateValue(key);
    if (forced) return forced;
    return ((ObjKeyIMP)gOrigCoreProductStateObjectForKey)(self, _cmd, key);
}

static void NullAdApplySpotifyOTASection(NSDictionary *section) {
    if (![section isKindOfClass:[NSDictionary class]]) return;
    NSArray *hooks = section[@"hooks"];
    if ([hooks isKindOfClass:[NSArray class]]) {
        NullAdApplyDynamicHookList(hooks);
    }
    NSArray *patterns = section[@"blockedUrlPatterns"];
    if ([patterns isKindOfClass:[NSArray class]] && patterns.count > 0) {
        NullAdSetBlockedURLPatterns(patterns);
    }
}

static void NullAdInstallSpotifyHooks(void) {
    // 1. Disable Spotify ad feature flags
    NullAdHookReturnBool(@"SPTAdsFeatureProperties", @"isAdsEnabled", NO);
    NullAdHookReturnBool(@"SPTAdsFeatureProperties", @"isAudioAdsEnabled", NO);
    NullAdHookReturnBool(@"SPTAdsFeatureProperties", @"isVideoAdsEnabled", NO);
    NullAdHookReturnBool(@"SPTAdsFeatureProperties", @"isBannerAdsEnabled", NO);
    NullAdHookReturnBool(@"SPTAdsFeatureProperties", @"isLeaderboardEnabled", NO);
    NullAdHookReturnBool(@"SPTAdsFeatureProperties", @"isHPTOEnabled", NO);
    NullAdHookReturnBool(@"SPTAdsFeatureProperties", @"isSponsoredSessionEnabled", NO);
    NullAdHookReturnBool(@"SPTAdsFeatureProperties", @"isPrerollEnabled", NO);

    // 2. Neutralize ad playback & ad telemetry managers
    NullAdHookVoidNoOp(@"SPTAdsManagerImplementation", @"playAd:");
    NullAdHookVoidNoOp(@"SPTAdsManagerImplementation", @"presentAd:");
    NullAdHookVoidNoOp(@"SPTAdsManagerImplementation", @"fetchAds:");
    NullAdHookVoidNoOp(@"SPTAdsBaseRegistryImplementation", @"processAdEvent:");
    NullAdHookVoidNoOp(@"SPTAdEventLogger", @"logEvent:");

    // 3. Override ad keys in Spotify ProductState
    NullAdReplaceInstanceMethod(@"SPTProductState", @"stringForKey:", (IMP)NullAdSwizzledPSStringForKey, &gOrigProductStateStringForKey);
    NullAdReplaceInstanceMethod(@"SPTCoreProductState", @"stringForKey:", (IMP)NullAdSwizzledCorePSStringForKey, &gOrigCoreProductStateStringForKey);
    NullAdReplaceInstanceMethod(@"SPTProductStateImplementation", @"stringForKey:", (IMP)NullAdSwizzledPSImplStringForKey, &gOrigProductStateImplStringForKey);
    NullAdReplaceInstanceMethod(@"SPTProductState", @"objectForKey:", (IMP)NullAdSwizzledPSObjectForKey, &gOrigProductStateObjectForKey);
    NullAdReplaceInstanceMethod(@"SPTCoreProductState", @"objectForKey:", (IMP)NullAdSwizzledCorePSObjectForKey, &gOrigCoreProductStateObjectForKey);

    // 4. Apply cached GitHub Silent OTA hooks
    NSDictionary *cached = NullAdLoadCachedOTADict(@"spotify");
    if (cached) {
        NullAdApplySpotifyOTASection(cached);
    }
}

static void NullAdSpotifyOnImageAdded(const struct mach_header *mh, intptr_t vmaddr_slide) {
    (void)mh;
    (void)vmaddr_slide;
    NullAdInstallSpotifyHooks();
}

__attribute__((constructor))
static void NullAdSpotifyInit(void) {
    @autoreleasepool {
        NullAdSetBlockedURLPatterns(@[
            @"/ads/",
            @"/ads/v",
            @"/ad-logic/",
            @"/gabo-receiver-service",
            @"adeventtracker.spotify.com",
            @"ads-fa.spotify.com",
            @"/sponsored",
            @"/hpto",
            @"/leaderboard",
            @"doubleclick.net",
            @"googlesyndication.com",
            @"googleadservices.com",
            @"scorecardresearch.com",
            @"moatads.com",
        ]);
        NullAdInstallNSURLSessionGuard();
        NullAdInstallSpotifyHooks();

        _dyld_register_func_for_add_image(NullAdSpotifyOnImageAdded);

        [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidFinishLaunchingNotification
                                                          object:nil
                                                           queue:[NSOperationQueue mainQueue]
                                                      usingBlock:^(NSNotification *note) {
            (void)note;
            NullAdInstallSpotifyHooks();

            NSUInteger count = NullAdHookCount();
            NSLog(@"[NullAdSpotify] Loaded v1.0.0 by Tran Thanh Dat (%lu hooks active)", (unsigned long)count);
            NullAdShowStartupBadge([NSString stringWithFormat:@"NullAd Spotify (%lu hooks) • by Tran Thanh Dat", (unsigned long)count]);

            NullAdSyncOTAInBackground(@"spotify", ^(NSDictionary *section) {
                NullAdApplySpotifyOTASection(section);
                NSLog(@"[NullAdSpotify] OTA hooks synced (%lu total hooks)", (unsigned long)NullAdHookCount());
            });
        }];
    }
}
