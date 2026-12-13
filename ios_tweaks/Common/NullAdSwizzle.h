// ios_tweaks/Common/NullAdSwizzle.h
// NullAd iOS Runtime Swizzling + Silent GitHub OTA Engine — by Tran Thanh Dat
#ifndef NULLAD_SWIZZLE_H
#define NULLAD_SWIZZLE_H

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#import <os/lock.h>

static os_unfair_lock gNullAdHookLock = OS_UNFAIR_LOCK_INIT;
static NSMutableSet<NSString *> *gNullAdHookedKeys = nil;

static inline BOOL NullAdMarkHooked(NSString *className, NSString *selectorName) {
    os_unfair_lock_lock(&gNullAdHookLock);
    if (!gNullAdHookedKeys) {
        gNullAdHookedKeys = [NSMutableSet set];
    }
    NSString *key = [NSString stringWithFormat:@"%@::%@", className, selectorName];
    BOOL already = [gNullAdHookedKeys containsObject:key];
    if (!already) {
        [gNullAdHookedKeys addObject:key];
    }
    os_unfair_lock_unlock(&gNullAdHookLock);
    return !already;
}

static inline NSUInteger NullAdHookCount(void) {
    os_unfair_lock_lock(&gNullAdHookLock);
    NSUInteger count = gNullAdHookedKeys.count;
    os_unfair_lock_unlock(&gNullAdHookLock);
    return count;
}

static BOOL NullAdReturnYesIMP(id self, SEL _cmd) { (void)self; (void)_cmd; return YES; }
static BOOL NullAdReturnNoIMP(id self, SEL _cmd) { (void)self; (void)_cmd; return NO; }
static id NullAdReturnNilIMP(id self, SEL _cmd) { (void)self; (void)_cmd; return nil; }
static id NullAdReturnEmptyArrayIMP(id self, SEL _cmd) { (void)self; (void)_cmd; return [NSMutableArray array]; }
static void NullAdVoidNoOpIMP(id self, SEL _cmd, ...) { (void)self; (void)_cmd; }

static inline BOOL NullAdReplaceInstanceMethod(NSString *className, NSString *selectorName, IMP newImp, IMP *origImpOut) {
    if (!className.length || !selectorName.length) return NO;
    Class cls = objc_getClass(className.UTF8String);
    if (!cls) return NO;
    SEL sel = sel_registerName(selectorName.UTF8String);
    Method method = class_getInstanceMethod(cls, sel);
    if (!method) return NO;
    if (!NullAdMarkHooked(className, selectorName)) return NO;

    IMP oldImp = method_setImplementation(method, newImp);
    if (origImpOut) {
        *origImpOut = oldImp;
    }
    return YES;
}

static inline BOOL NullAdHookReturnBool(NSString *className, NSString *selectorName, BOOL value) {
    IMP targetImp = value ? (IMP)NullAdReturnYesIMP : (IMP)NullAdReturnNoIMP;
    return NullAdReplaceInstanceMethod(className, selectorName, targetImp, NULL);
}

static inline BOOL NullAdHookReturnNil(NSString *className, NSString *selectorName) {
    return NullAdReplaceInstanceMethod(className, selectorName, (IMP)NullAdReturnNilIMP, NULL);
}

static inline BOOL NullAdHookReturnEmptyArray(NSString *className, NSString *selectorName) {
    return NullAdReplaceInstanceMethod(className, selectorName, (IMP)NullAdReturnEmptyArrayIMP, NULL);
}

static inline BOOL NullAdHookVoidNoOp(NSString *className, NSString *selectorName) {
    return NullAdReplaceInstanceMethod(className, selectorName, (IMP)NullAdVoidNoOpIMP, NULL);
}

static inline NSUInteger NullAdApplyDynamicHookList(NSArray<NSDictionary *> *hooks) {
    if (![hooks isKindOfClass:[NSArray class]]) return 0;
    NSUInteger applied = 0;
    for (NSDictionary *item in hooks) {
        if (![item isKindOfClass:[NSDictionary class]]) continue;
        NSString *cls = item[@"class"];
        NSString *sel = item[@"selector"];
        NSString *act = item[@"action"];
        if (![cls isKindOfClass:[NSString class]] || ![sel isKindOfClass:[NSString class]] || ![act isKindOfClass:[NSString class]]) {
            continue;
        }
        BOOL ok = NO;
        if ([act isEqualToString:@"return_yes"]) {
            ok = NullAdHookReturnBool(cls, sel, YES);
        } else if ([act isEqualToString:@"return_no"]) {
            ok = NullAdHookReturnBool(cls, sel, NO);
        } else if ([act isEqualToString:@"return_nil"]) {
            ok = NullAdHookReturnNil(cls, sel);
        } else if ([act isEqualToString:@"return_empty_array"]) {
            ok = NullAdHookReturnEmptyArray(cls, sel);
        } else if ([act isEqualToString:@"void_noop"]) {
            ok = NullAdHookVoidNoOp(cls, sel);
        }
        if (ok) applied++;
    }
    return applied;
}

/// Fetches `ota/ios_tweak_hooks.json` silently from GitHub (cached in NSUserDefaults)
/// so new ObjC hooks or URL patterns can be pushed via Git without re-injecting via Sideloadly.
static inline NSDictionary *NullAdLoadCachedOTADict(NSString *appKey) {
    NSData *cached = [[NSUserDefaults standardUserDefaults] dataForKey:@"nullad_tweak_ota_json"];
    if (!cached) return nil;
    NSDictionary *root = [NSJSONSerialization JSONObjectWithData:cached options:0 error:nil];
    if (![root isKindOfClass:[NSDictionary class]]) return nil;
    NSDictionary *section = root[appKey];
    return [section isKindOfClass:[NSDictionary class]] ? section : nil;
}

static inline void NullAdSyncOTAInBackground(NSString *appKey, void (^onUpdated)(NSDictionary *section)) {
    NSURL *url = [NSURL URLWithString:@"https://raw.githubusercontent.com/tobidt912/nulladd/main/ota/ios_tweak_hooks.json"];
    if (!url) return;

    NSURLSessionConfiguration *cfg = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    cfg.timeoutIntervalForRequest = 10.0;
    cfg.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    NSURLSession *session = [NSURLSession sessionWithConfiguration:cfg];

    NSURLSessionDataTask *task = [session dataTaskWithURL:url completionHandler:^(NSData *data, NSURLResponse *resp, NSError *err) {
        if (err || !data) return;
        NSHTTPURLResponse *http = (NSHTTPURLResponse *)resp;
        if ([http isKindOfClass:[NSHTTPURLResponse class]] && http.statusCode != 200) return;

        NSDictionary *root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (![root isKindOfClass:[NSDictionary class]]) return;

        [[NSUserDefaults standardUserDefaults] setObject:data forKey:@"nullad_tweak_ota_json"];
        NSDictionary *section = root[appKey];
        if ([section isKindOfClass:[NSDictionary class]] && onUpdated) {
            dispatch_async(dispatch_get_main_queue(), ^{
                onUpdated(section);
            });
        }
    }];
    [task resume];
}

/// Shows a sleek, non-interactive 2.2-second monochrome pill at app startup confirming
/// NullAd tweak loaded cleanly inside the target app.
static inline void NullAdShowStartupBadge(NSString *message) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.4 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        UIWindow *keyWindow = nil;
        for (UIScene *scene in [UIApplication sharedApplication].connectedScenes) {
            if (scene.activationState == UISceneActivationStateForegroundActive &&
                [scene isKindOfClass:[UIWindowScene class]]) {
                UIWindowScene *ws = (UIWindowScene *)scene;
                for (UIWindow *w in ws.windows) {
                    if (w.isKeyWindow) {
                        keyWindow = w;
                        break;
                    }
                }
                if (!keyWindow) keyWindow = ws.windows.firstObject;
                if (keyWindow) break;
            }
        }
        if (!keyWindow) return;

        UILabel *pill = [[UILabel alloc] init];
        pill.text = [NSString stringWithFormat:@"  Ø %@  ", message];
        pill.font = [UIFont systemFontOfSize:11.5 weight:UIFontWeightSemibold];
        pill.textColor = [UIColor colorWithWhite:0.96 alpha:1.0];
        pill.backgroundColor = [UIColor colorWithRed:0.06 green:0.06 blue:0.08 alpha:0.92];
        pill.layer.cornerRadius = 14.0;
        pill.layer.masksToBounds = YES;
        pill.layer.borderWidth = 0.8;
        pill.layer.borderColor = [UIColor colorWithWhite:0.28 alpha:1.0].CGColor;
        pill.userInteractionEnabled = NO;
        pill.alpha = 0.0;
        [pill sizeToFit];

        CGFloat topInset = keyWindow.safeAreaInsets.top;
        CGFloat w = MIN(pill.bounds.size.width + 12.0, keyWindow.bounds.size.width - 32.0);
        CGFloat h = 28.0;
        pill.frame = CGRectMake((keyWindow.bounds.size.width - w) / 2.0, topInset + 8.0, w, h);
        pill.textAlignment = NSTextAlignmentCenter;

        [keyWindow addSubview:pill];

        [UIView animateWithDuration:0.25 animations:^{
            pill.alpha = 1.0;
        } completion:^(BOOL finished) {
            (void)finished;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [UIView animateWithDuration:0.35 animations:^{
                    pill.alpha = 0.0;
                } completion:^(BOOL done) {
                    (void)done;
                    [pill removeFromSuperview];
                }];
            });
        }];
    });
}

#endif // NULLAD_SWIZZLE_H
