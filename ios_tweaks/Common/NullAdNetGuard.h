// ios_tweaks/Common/NullAdNetGuard.h
// Defensive NSURLSession ad-endpoint blocker for injected iOS tweaks — by Tran Thanh Dat
#ifndef NULLAD_NET_GUARD_H
#define NULLAD_NET_GUARD_H

#import <Foundation/Foundation.h>
#import <objc/runtime.h>
#import <os/lock.h>

static os_unfair_lock gNullAdNetLock = OS_UNFAIR_LOCK_INIT;
static NSArray<NSString *> *gNullAdBlockedPatterns = nil;
static IMP gOrigDataTaskWithReqHandler = NULL;
static IMP gOrigDataTaskWithURLHandler = NULL;
static IMP gOrigDataTaskWithReq = NULL;
static IMP gOrigDataTaskWithURL = NULL;

static inline void NullAdSetBlockedURLPatterns(NSArray<NSString *> *patterns) {
    os_unfair_lock_lock(&gNullAdNetLock);
    NSMutableArray<NSString *> *clean = [NSMutableArray arrayWithCapacity:patterns.count];
    for (NSString *p in patterns) {
        if ([p isKindOfClass:[NSString class]] && p.length > 0) {
            [clean addObject:p.lowercaseString];
        }
    }
    gNullAdBlockedPatterns = [clean copy];
    os_unfair_lock_unlock(&gNullAdNetLock);
}

static inline BOOL NullAdIsBlockedURL(NSURL *url) {
    if (!url) return NO;
    NSString *abs = url.absoluteString.lowercaseString;
    if (!abs.length) return NO;
    // Never block our own GitHub OTA endpoint
    if ([abs containsString:@"raw.githubusercontent.com/tobidt912/nulladd"]) {
        return NO;
    }
    os_unfair_lock_lock(&gNullAdNetLock);
    NSArray<NSString *> *patterns = gNullAdBlockedPatterns;
    os_unfair_lock_unlock(&gNullAdNetLock);

    for (NSString *p in patterns) {
        if ([abs containsString:p]) {
            return YES;
        }
    }
    return NO;
}

typedef NSURLSessionDataTask *(*DataTaskReqHandlerIMP)(id, SEL, NSURLRequest *, void (^)(NSData *, NSURLResponse *, NSError *));
typedef NSURLSessionDataTask *(*DataTaskURLHandlerIMP)(id, SEL, NSURL *, void (^)(NSData *, NSURLResponse *, NSError *));
typedef NSURLSessionDataTask *(*DataTaskReqIMP)(id, SEL, NSURLRequest *);
typedef NSURLSessionDataTask *(*DataTaskURLIMP)(id, SEL, NSURL *);

static inline NSURLSessionDataTask *NullAdCreateCancelledDummyTask(id session) {
    NSURLRequest *req = [NSURLRequest requestWithURL:[NSURL URLWithString:@"https://127.0.0.1:1/nullad-blocked"]];
    NSURLSessionDataTask *task = ((DataTaskReqIMP)gOrigDataTaskWithReq)(session, @selector(dataTaskWithRequest:), req);
    [task cancel];
    return task;
}

static NSURLSessionDataTask *NullAdSwizzledDataTaskWithReqHandler(
    id self,
    SEL _cmd,
    NSURLRequest *request,
    void (^completionHandler)(NSData *, NSURLResponse *, NSError *)
) {
    if (NullAdIsBlockedURL(request.URL)) {
        NSURL *origURL = request.URL ?: [NSURL URLWithString:@"https://localhost/"];
        NSHTTPURLResponse *fakeResp = [[NSHTTPURLResponse alloc] initWithURL:origURL
                                                                  statusCode:200
                                                                 HTTPVersion:@"HTTP/1.1"
                                                                headerFields:@{@"Content-Type": @"application/json"}];
        NSData *emptyJson = [@"{}" dataUsingEncoding:NSUTF8StringEncoding];
        if (completionHandler) {
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
                completionHandler(emptyJson, fakeResp, nil);
            });
        }
        return NullAdCreateCancelledDummyTask(self);
    }
    return ((DataTaskReqHandlerIMP)gOrigDataTaskWithReqHandler)(self, _cmd, request, completionHandler);
}

static NSURLSessionDataTask *NullAdSwizzledDataTaskWithURLHandler(
    id self,
    SEL _cmd,
    NSURL *url,
    void (^completionHandler)(NSData *, NSURLResponse *, NSError *)
) {
    if (NullAdIsBlockedURL(url)) {
        NSHTTPURLResponse *fakeResp = [[NSHTTPURLResponse alloc] initWithURL:url
                                                                  statusCode:200
                                                                 HTTPVersion:@"HTTP/1.1"
                                                                headerFields:@{@"Content-Type": @"application/json"}];
        NSData *emptyJson = [@"{}" dataUsingEncoding:NSUTF8StringEncoding];
        if (completionHandler) {
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
                completionHandler(emptyJson, fakeResp, nil);
            });
        }
        return NullAdCreateCancelledDummyTask(self);
    }
    return ((DataTaskURLHandlerIMP)gOrigDataTaskWithURLHandler)(self, _cmd, url, completionHandler);
}

static NSURLSessionDataTask *NullAdSwizzledDataTaskWithReq(id self, SEL _cmd, NSURLRequest *request) {
    if (NullAdIsBlockedURL(request.URL)) {
        return NullAdCreateCancelledDummyTask(self);
    }
    return ((DataTaskReqIMP)gOrigDataTaskWithReq)(self, _cmd, request);
}

static NSURLSessionDataTask *NullAdSwizzledDataTaskWithURL(id self, SEL _cmd, NSURL *url) {
    if (NullAdIsBlockedURL(url)) {
        return NullAdCreateCancelledDummyTask(self);
    }
    return ((DataTaskURLIMP)gOrigDataTaskWithURL)(self, _cmd, url);
}

static inline void NullAdInstallNSURLSessionGuard(void) {
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        Class cls = [NSURLSession class];
        if (!cls) return;

        Method m1 = class_getInstanceMethod(cls, @selector(dataTaskWithRequest:completionHandler:));
        if (m1) gOrigDataTaskWithReqHandler = method_setImplementation(m1, (IMP)NullAdSwizzledDataTaskWithReqHandler);

        Method m2 = class_getInstanceMethod(cls, @selector(dataTaskWithURL:completionHandler:));
        if (m2) gOrigDataTaskWithURLHandler = method_setImplementation(m2, (IMP)NullAdSwizzledDataTaskWithURLHandler);

        Method m3 = class_getInstanceMethod(cls, @selector(dataTaskWithRequest:));
        if (m3) gOrigDataTaskWithReq = method_setImplementation(m3, (IMP)NullAdSwizzledDataTaskWithReq);

        Method m4 = class_getInstanceMethod(cls, @selector(dataTaskWithURL:));
        if (m4) gOrigDataTaskWithURL = method_setImplementation(m4, (IMP)NullAdSwizzledDataTaskWithURL);
    });
}

#endif // NULLAD_NET_GUARD_H
