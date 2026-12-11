#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "Interfaces/IHttpRequest.h"
#include "KPCastleActor.generated.h"

class UStaticMesh;
class UStaticMeshComponent;
class STextBlock;
class SWidget;
class SWrapBox;
class ACameraActor;

/** Одна постройка так, как её прислал сервер. */
struct FKPBuilding
{
	FString Id;
	FString Type;
	int32 Level = 1;
	int32 X = -1;
	int32 Y = -1;
	bool bUpgrading = false;
	bool bBuilding = false; // ещё строится: на клетках только леса
	int32 Size = 1;         // сторона в клетках
	FString InfoLine;       // работники, выработка
	FString OrderTarget;    // у башни: в кого стрелять
	FString OrderTop;
	int32 OrderHold = 0;
	// для панели выбранной постройки
	FString Name;
	int32 MaxLevel = 1;
	FString UpgradeLine;   // «До уровня 2: Дерево 50, Камень 10, 12 мин» или пусто, если выше некуда
	FString ReadyLine;     // «Готово к сбору: Зерно 40» или пусто
};

/**
 * Замок на клетке. Клиент ничего не считает: он входит на сервер, раз в две секунды
 * спрашивает состояние замка и рисует постройки простыми фигурами.
 * В редакторе, без сервера, показывает стартовую расстановку.
 */
UCLASS()
class AKPCastleActor : public AActor
{
	GENERATED_BODY()

public:
	AKPCastleActor();

	virtual void OnConstruction(const FTransform& Transform) override;
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

	/** Сторона клетки, см. */
	UPROPERTY(EditAnywhere, Category = "Замок")
	float CellSize = 200.f;

	UPROPERTY(EditAnywhere, Category = "Замок")
	int32 GridWidth = 88;

	UPROPERTY(EditAnywhere, Category = "Замок")
	int32 GridHeight = 88;

private:
	// ----- вид -----
	TArray<FKPBuilding> Buildings;
	FString ShownSignature;
	bool bInConstruction = false;
	FString SelectedId;                                   // выбранная постройка
	FString PartOwnerId;                                  // чью часть сейчас ставит Part()
	TMap<TWeakObjectPtr<UPrimitiveComponent>, FString> PartOwners;
	TSharedPtr<class FJsonObject> ResourceNames;

	void UseStartLayout();
	void Rebuild();
	void BuildOne(const FKPBuilding& B);
	void BuildWalls(int32 WallLevel, int32 GateLevel, bool bWallUp, bool bGateUp);
	FVector CellCenter(int32 X, int32 Y) const;
	UStaticMeshComponent* Part(UStaticMesh* Mesh, const FVector& BottomCenter, const FVector& Size, const TCHAR* Material);
	void Box(float X, float Y, float Z, float SX, float SY, float SZ, const TCHAR* Material);
	void Cyl(float X, float Y, float Z, float D, float H, const TCHAR* Material);
	void Cone(float X, float Y, float Z, float D, float H, const TCHAR* Material);
	// срубы и тесовые крыши (облик деревянной Руси по эскизам)
	UStaticMeshComponent* PartAt(UStaticMesh* Mesh, const FVector& Center, const FVector& Size, const FRotator& Rot, const TCHAR* Material);
	void LogX(float X, float Y, float Z, float Len, float D, int32 Tint);
	void LogY(float X, float Y, float Z, float Len, float D, int32 Tint);
	float LogWalls(float X, float Y, float Z, float SX, float SY, float H, float D = 30.f);
	void Gable(float X, float Y, float Z, float SX, float SY, float Rise, bool bRidgeAlongX, float D = 30.f);
	bool Model(const TCHAR* Name, float X, float Y, float Z, const FVector& Scale, float Yaw = 0.f);
	bool HasModel(const TCHAR* Name) const;
	void LevelPips(float X, float Y, int32 Level);
	void Scaffold(float X, float Y, float Half, float H);
	void SelectionFrame(float X, float Y, float Half);

	// ----- выбор и приказы -----
	void OnClick();
	void SelectAtScreen(const FVector2D& Screen);
	void Select(const FString& Id);
	void SelectCell(int32 X, int32 Y);
	void SendBuild(const FString& BuildingType);
	int32 SelCellX = -1;                                  // выбранная свободная клетка
	int32 SelCellY = -1;
	struct FKPOffer { FString Type; FString Label; bool bBlocked = false; int32 Size = 1; };
	TArray<FKPOffer> Buildable;                           // что можно заложить
	int32 LandFrom = 22;                                  // своя земля: клетки [LandFrom, LandTo)
	int32 LandTo = 66;
	FVector BuildingCenter(const FKPBuilding& B) const;
	void BuildWallCells();
	TArray<FString> Terrain;                              // строки своей земли: '.' земля, 'f' лес, 'r' скалы
	FString TerrainShown;
	void BuildTerrain();
	TCHAR TerrainAt(int32 X, int32 Y) const;
	FString TimeText(double Minutes) const;

	// ----- камера -----
	UPROPERTY(Transient)
	TObjectPtr<ACameraActor> ViewCam;
	FVector Focus = FVector::ZeroVector;
	float Zoom = 3000.f;
	void PanForward(float V);
	void PanRight(float V);
	void ZoomAxis(float V);
	void UpdateCamera();
	void SendOrder(const FString& Type, const FString& BuildingId, const FString& BuildingType = FString(), int32 X = -1, int32 Y = -1);
	void OnOrder(FHttpRequestPtr Req, FHttpResponsePtr Res, bool bOk);
	void RefreshPanel();
	const FKPBuilding* FindBuilding(const FString& Id) const;
	FString CostLine(const TSharedPtr<class FJsonObject>& Cost) const;

	UPROPERTY(Transient)
	TObjectPtr<UStaticMesh> CubeMesh;
	UPROPERTY(Transient)
	TObjectPtr<UStaticMesh> CylMesh;
	UPROPERTY(Transient)
	TObjectPtr<UStaticMesh> ConeMesh;

	// ----- связь с сервером -----
	FString ServerUrl;
	FString Token;
	FString AccountName;
	FString AccountPassword;
	FTimerHandle PollTimer;
	bool bRequestInFlight = false;

	void LoadAccount();
	void SaveAccount() const;
	void SignIn(bool bRegister);
	void Poll();
	void OnSignIn(FHttpRequestPtr Req, FHttpResponsePtr Res, bool bOk, bool bWasRegister);
	void OnCastle(FHttpRequestPtr Req, FHttpResponsePtr Res, bool bOk);
	void ApplyCastle(const TSharedPtr<class FJsonObject>& Castle);

	// ----- надпись на экране -----
	TSharedPtr<STextBlock> StatusText;
	TSharedPtr<SWidget> StatusRoot;
	TSharedPtr<STextBlock> PanelText;
	TSharedPtr<STextBlock> NoticeText;
	TSharedPtr<SWidget> UpgradeButton;
	TSharedPtr<SWrapBox> BuildRow;
	TSharedPtr<SWidget> DemolishButton;
	FString Notice;
	TSharedPtr<SWrapBox> WarRow;

	// ----- войско и бой -----
	TArray<FKPOffer> Units;                               // кого можно обучить: решает сервер
	int32 WoundedNow = 0;
	FString OrderUnit;                                    // род войск для приказа train
	int32 OrderCount = 0;
	FString LastBattleId;
	FString LastBattleLine;
	bool bBattlesSeen = false;
	struct FKPFighter { bool bAttacker = false; bool bDead = false; FVector Pos; FVector To; float Speed = 0; TWeakObjectPtr<UStaticMeshComponent> Body; };
	TMap<int32, FKPFighter> Fighters;
	TArray<TSharedPtr<class FJsonValue>> BattleEvents;
	int32 NextEvent = 0;
	float BattleTime = 0;
	float StepSeconds = 0.5f;
	float BattleEndHold = 0;
	FTimerHandle BattleTimer;
	void SendTrain(const FString& Unit, int32 Count);
	TSharedPtr<class FJsonObject> RaidArmy;               // состав ближайшей осады: им же идёт пробный штурм
	FString RaidSide;
	bool bTrial = false;
	void SendTrial();

	// ----- карта государства -----
	struct FKPSite { FString Id; FString Kind; FString Name; FString Res; int32 X = 0; int32 Y = 0; int32 Level = 1; int32 Power = 0; int32 Loot = 0; int32 Travel = 0; bool bMine = false; };
	TArray<FKPSite> Sites;
	FString RealmSignature;
	FString SelectedSite;
	FString RealmLine;
	bool bMapMode = false;
	bool bRealmBuilt = false;
	bool bRealmInFlight = false;
	FVector MapOrigin = FVector(0.f, 80000.f, 0.f);
	float MapCell = 250.f;
	FVector OtherFocus = FVector(0.f, 80000.f, 0.f);
	float OtherZoom = 5200.f;
	FName PartTag;
	TSharedPtr<class FJsonObject> HomeArmy;
	TSharedPtr<STextBlock> MapButtonText;
	void ToggleMap();
	void PollRealm();
	void ApplyRealm(const TSharedPtr<class FJsonObject>& Realm);
	void RebuildRealm();
	void BuildRealmLand();
	FVector SitePos(int32 X, int32 Y) const;
	const FKPSite* FindSite(const FString& Id) const;
	struct FKPMarch { FVector From; FVector To; float Frac = 0; float Rate = 0; bool bScout = false; TArray<TWeakObjectPtr<UStaticMeshComponent>> Bodies; };
	TArray<FKPMarch> Squads;
	FTimerHandle MarchTimer;
	void MarchTick();
	void FetchReplay(const FString& BattleId);
	void StartReplay(const TSharedPtr<class FJsonObject>& Replay);
	void BattleTick();
	void ClearBattle();
	FVector LandPos(double X, double Y) const;
	void SetStatus(const FString& Text);
};
