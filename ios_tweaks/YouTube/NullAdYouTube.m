// ios_tweaks/YouTube/NullAdYouTube.m
// NullAdYouTube.dylib — Custom YouTube iOS AdBlock + Background Play + PiP Tweak
// Built for stock non-jailbroken iOS via Sideloadly — by Tran Thanh Dat

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <AVFoundation/AVFoundation.h>
#import <mach-o/dyld.h>
#import "../Common/NullAdSwizzle.h"
#import "../Common/NullAdNetGuard.h"

typedef id (*ObjNoArgIMP)(id, SEL);
typedef BOOL (*BoolNoArgIMP)(id, SEL);

static IMP gOrigItemSectionContents = NULL;
static IMP gOrigRichGridContents = NULL;
static IMP gOrigSectionListContents = NULL;
static IMP gOrigWatchNextPanels = NULL;

static inline BOOL NullAdSafeBoolGetter(id obj, const char *selName) {
    if (!obj) return NO;
    SEL sel = sel_registerName(selName);
    if (![obj respondsToSelector:sel]) return NO;
    IMP imp = [obj methodForSelector:sel];
    if (!imp) return NO;
    return ((BoolNoArgIMP)imp)(obj, sel);
}

static inline id NullAdSafeObjGetter(id obj, const char *selName) {
    if (!obj) return nil;
    SEL sel = sel_registerName(selName);
    if (![obj respondsToSelector:sel]) return nil;
    IMP imp = [obj methodForSelector:sel];
    if (!imp) return nil;
    return ((ObjNoArgIMP)imp)(obj, sel);
}

static BOOL NullAdIsYouTubeAdItem(id item) {
    if (!item) return NO;

    NSString *clsName = NSStringFromClass([item class]);
    if (clsName.length > 0) {
        if ([clsName containsString:@"AdSlot"] ||
            [clsName containsString:@"AdPlacement"] ||
            [clsName containsString:@"PromotedSparkles"] ||
            [clsName containsString:@"PromotedVideo"] ||
            [clsName containsString:@"DisplayAd"] ||
            [clsName containsString:@"InFeedAd"] ||
            [clsName containsString:@"MastheadAd"] ||
            [clsName containsString:@"BannerPromo"] ||
            [clsName containsString:@"MealbarPromo"] ||
            [clsName containsString:@"AdsEngagementPanel"]) {
            return YES;
        }
    }

    // Fast O(1) GPBMessage protobuf bitfield checks
    static const char *kAdHasSelectors[] = {
        "hasAdSlotRenderer",
        "hasPromotedSparklesWebRenderer",
        "hasPromotedSparklesTextSearchRenderer",
        "hasPromotedVideoRenderer",
        "hasCompactPromotedVideoRenderer",
        "hasInFeedAdLayoutRenderer",
        "hasBannerPromoRenderer",
        "hasStatementBannerRenderer",
        "hasMealbarPromoRenderer",
        "hasDisplayAdRenderer",
        "hasVideoMastheadAdRenderer",
        "hasBrandVideoSingletonRenderer",
        "hasActionCompanionAdRenderer",
        "hasAdsEngagementPanelContentRenderer",
        "hasPlayerLegacyDesktopWatchAdsRenderer",
    };
    const size_t n = sizeof(kAdHasSelectors) / sizeof(kAdHasSelectors[0]);
    for (size_t i = 0; i < n; i++) {
        if (NullAdSafeBoolGetter(item, kAdHasSelectors[i])) {
            return YES;
        }
    }

    // Check richItemRenderer -> content wrapper
    if (NullAdSafeBoolGetter(item, "hasRichItemRenderer")) {
        id rich = NullAdSafeObjGetter(item, "richItemRenderer");
        id content = NullAdSafeObjGetter(rich, "content");
        if (content && NullAdIsYouTubeAdItem(content)) {
            return YES;
        }
    }

    // Check engagementPanelSectionListRenderer targetId == engagement-panel-ads
    if (NullAdSafeBoolGetter(item, "hasEngagementPanelSectionListRenderer")) {
        id panel = NullAdSafeObjGetter(item, "engagementPanelSectionListRenderer");
        id targetId = NullAdSafeObjGetter(panel, "targetId");
        if ([targetId isKindOfClass:[NSString class]] &&
            [[(NSString *)targetId lowercaseString] containsString:@"ads"]) {
            return YES;
        }
        id content = NullAdSafeObjGetter(panel, "content");
        if (content && NullAdIsYouTubeAdItem(content)) {
            return YES;
        }
    }

    return NO;
}

static NSMutableArray *NullAdFilterArray(id rawArray) {
    if (![rawArray isKindOfClass:[NSArray class]]) return rawArray;
    NSArray *arr = (NSArray *)rawArray;
    if (arr.count == 0) return rawArray;

    NSMutableArray *filtered = nil;
    for (NSUInteger i = 0; i < arr.count; i++) {
        id elem = arr[i];
        if (NullAdIsYouTubeAdItem(elem)) {
            if (!filtered) {
                filtered = [[arr subarrayWithRange:NSMakeRange(0, i)] mutableCopy];
            }
        } else if (filtered) {
            [filtered addObject:elem];
        }
    }
    return filtered ? filtered : rawArray;
}

static id NullAdSwizzledItemSectionContents(id self, SEL _cmd) {
    id arr = ((ObjNoArgIMP)gOrigItemSectionContents)(self, _cmd);
    return NullAdFilterArray(arr);
}

static id NullAdSwizzledRichGridContents(id self, SEL _cmd) {
    id arr = ((ObjNoArgIMP)gOrigRichGridContents)(self, _cmd);
    return NullAdFilterArray(arr);
}

static id NullAdSwizzledSectionListContents(id self, SEL _cmd) {
    id arr = ((ObjNoArgIMP)gOrigSectionListContents)(self, _cmd);
    return NullAdFilterArray(arr);
}

static id NullAdSwizzledWatchNextPanels(id self, SEL _cmd) {
    id arr = ((ObjNoArgIMP)gOrigWatchNextPanels)(self, _cmd);
    return NullAdFilterArray(arr);
}

static void NullAdApplyYouTubeOTASection(NSDictionary *section) {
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

static void NullAdInstallYouTubeHooks(void) {
    // 1. Player ad payload neutralization (YTIPlayerResponse / YTPlayerResponse)
    NullAdHookReturnEmptyArray(@"YTIPlayerResponse", @"adPlacementsArray");
    NullAdHookReturnEmptyArray(@"YTIPlayerResponse", @"playerAdsArray");
    NullAdHookReturnEmptyArray(@"YTIPlayerResponse", @"adSlotsArray");
    NullAdHookReturnNil(@"YTIPlayerResponse", @"adBreakHeartbeatParams");
    NullAdHookReturnBool(@"YTIPlayerResponse", @"isMonetized", NO);

    // 2. Ad scheduling & slot control flow
    NullAdHookVoidNoOp(@"YTAdsInnerTubeContextDecorator", @"decorateContext:");
    NullAdHookVoidNoOp(@"YTAdsControlFlowManager", @"requestAdsForSlot:");
    NullAdHookVoidNoOp(@"YTAdsControlFlowManager", @"enterSlot:");
    NullAdHookVoidNoOp(@"YTAdsControlFlowManager", @"scheduleSlot:");
    NullAdHookVoidNoOp(@"YTAdsControlFlowManager", @"fulfillSlot:");
    NullAdHookReturnNil(@"YTIAdPlacementRenderer", @"renderer");
    NullAdHookReturnNil(@"YTIAdSlotRenderer", @"fulfillmentContent");
    NullAdHookReturnNil(@"YTIAdBreakServiceRenderer", @"adBreakParams");
    NullAdHookReturnBool(@"YTDataUtils", @"isAdEnabled", NO);

    // 3. Feed / Watch-Next / Engagement Panel ad stripping
    NullAdReplaceInstanceMethod(@"YTIItemSectionRenderer", @"contentsArray", (IMP)NullAdSwizzledItemSectionContents, &gOrigItemSectionContents);
    NullAdReplaceInstanceMethod(@"YTIRichGridRenderer", @"contentsArray", (IMP)NullAdSwizzledRichGridContents, &gOrigRichGridContents);
    NullAdReplaceInstanceMethod(@"YTISectionListRenderer", @"contentsArray", (IMP)NullAdSwizzledSectionListContents, &gOrigSectionListContents);
    NullAdReplaceInstanceMethod(@"YTIWatchNextResponse", @"engagementPanelsArray", (IMP)NullAdSwizzledWatchNextPanels, &gOrigWatchNextPanels);

    // 4. Background Play & Picture-in-Picture (PiP)
    NullAdHookReturnBool(@"YTIPlayabilityStatus", @"isPlayableInBackground", YES);
    NullAdHookReturnBool(@"YTIPlayabilityStatus", @"hasBackgroundability", YES);
    NullAdHookReturnBool(@"YTIBackgroundabilityRenderer", @"playableInBackground", YES);
    NullAdHookReturnBool(@"YTPlayerResponse", @"isPlayableInBackground", YES);
    NullAdHookReturnBool(@"YTSingleVideo", @"isPlayableInBackground", YES);
    NullAdHookReturnBool(@"MLHAMQueuePlayer", @"isPlayableInBackground", YES);
    NullAdHookReturnBool(@"YTLocalPlaybackController", @"isPlayableInBackground", YES);
    NullAdHookReturnBool(@"YTIPlayabilityStatus", @"isPictureInPictureEnabled", YES);
    NullAdHookReturnBool(@"YTBackgroundabilityInfo", @"isPictureInPictureEnabled", YES);

    // 5. Apply cached GitHub Silent OTA hooks (survives future YouTube class renames)
    NSDictionary *cached = NullAdLoadCachedOTADict(@"youtube");
    if (cached) {
        NullAdApplyYouTubeOTASection(cached);
    }
}

static void NullAdOnImageAdded(const struct mach_header *mh, intptr_t vmaddr_slide) {
    (void)mh;
    (void)vmaddr_slide;
    // Triggered as soon as YouTube's Module_Framework finishes loading into memory
    NullAdInstallYouTubeHooks();
}

__attribute__((constructor))
static void NullAdYouTubeInit(void) {
    @autoreleasepool {
        NullAdSetBlockedURLPatterns(@[
            @"/pagead/",
            @"/ptracking",
            @"/api/stats/ads",
            @"/get_midroll_info",
            @"/pcs/activeview",
            @"doubleclick.net",
            @"googlesyndication.com",
            @"googleadservices.com",
        ]);
        NullAdInstallNSURLSessionGuard();
        NullAdInstallYouTubeHooks();

        // Catch lazy-loaded frameworks like Module_Framework.framework
        _dyld_register_func_for_add_image(NullAdOnImageAdded);

        [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidFinishLaunchingNotification
                                                          object:nil
                                                           queue:[NSOperationQueue mainQueue]
                                                      usingBlock:^(NSNotification *note) {
            (void)note;
            NullAdInstallYouTubeHooks();

            // Configure playback audio session for background listening
            [[AVAudioSession sharedInstance] setCategory:AVAudioSessionCategoryPlayback error:nil];

            NSUInteger count = NullAdHookCount();
            NSLog(@"[NullAdYouTube] Loaded v1.0.0 by Tran Thanh Dat (%lu hooks active)", (unsigned long)count);
            NullAdShowStartupBadge([NSString stringWithFormat:@"NullAd YouTube (%lu hooks) • by Tran Thanh Dat", (unsigned long)count]);

            // Silently sync latest OTA hooks from GitHub in background
            NullAdSyncOTAInBackground(@"youtube", ^(NSDictionary *section) {
                NullAdApplyYouTubeOTASection(section);
                NSLog(@"[NullAdYouTube] OTA hooks synced (%lu total hooks)", (unsigned long)NullAdHookCount());
            });
        }];
    }
}
