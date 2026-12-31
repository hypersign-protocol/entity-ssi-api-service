import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CreatePresentationTemplateDto } from '../dto/create-presentation-templete.dto';
import { UpdatePresentationDto } from '../dto/update-presentation.dto';
import { PresentationTemplateRepository } from '../repository/presentation-template.repository';
import { PresentationTemplate } from '../schemas/presentation-template.schema';
import {
  CreatePresentationDto,
  CreatePresentationRequestDto,
} from '../dto/create-presentation-request.dto';
import {
  HypersignVerifiablePresentation,
  HypersignDID,
  IVerifiableCredential,
  IVerifiablePresentation,
  IKeyType,
} from 'hs-ssi-sdk';
import { ConfigService } from '@nestjs/config';
import { HidWalletService } from 'src/hid-wallet/services/hid-wallet.service';
import {
  DidMetaDataRepo,
  DidRepository,
} from 'src/did/repository/did.repository';
import { VerifyPresentationDto } from '../dto/verify-presentation.dto';
import { getAppVault } from '../../utils/app-vault-service';
import { generateAppId } from 'src/utils/utils';
import { VerificationMethodRelationships } from 'hs-ssi-sdk/build/libs/generated/ssi/client/enums';
import { DidSSIService } from 'src/did/services/did.ssi.service';
import { DidService } from 'src/did/services/did.service';
import { CredentialRepository } from 'src/credential/repository/credential.repository';
@Injectable()
export class PresentationService {
  constructor(
    private readonly presentationtempleteReopsitory: PresentationTemplateRepository,
  ) {}
  async createPresentationTemplate(
    createPresentationTemplateDto: CreatePresentationTemplateDto,
    appDetail,
  ): Promise<PresentationTemplate> {
    Logger.log(
      'createPresentationTemplate() method: starts....',
      'PresentationService',
    );

    const { domain, name, query } = createPresentationTemplateDto;
    const templateDetail = await this.presentationtempleteReopsitory.findOne({
      appId: appDetail.appId,
      name,
    });
    if (templateDetail) {
      throw new BadRequestException([
        `Template name must be unique`,
        `${name} already exists`,
      ]);
    }
    const newPresentationTemplate = this.presentationtempleteReopsitory.create({
      appId: appDetail.appId,
      domain,
      query,
      name,
    });
    Logger.log(
      'createPresentationTemplate() method: ends....',
      'PresentationService',
    );

    return newPresentationTemplate;
  }

  async fetchListOfPresentationTemplate(
    paginationOption,
    appDetail,
  ): Promise<PresentationTemplate[]> {
    Logger.log(
      'fetchListOfPresentationTemplate() method: starts....',
      'PresentationService',
    );

    const skip = (paginationOption.page - 1) * paginationOption.limit;
    paginationOption['skip'] = skip;
    const templateList = await this.presentationtempleteReopsitory.find({
      appId: appDetail.appId,
      paginationOption,
    });
    // if (templateList.length <= 0) {
    //   throw new NotFoundException([
    //     `No template has created for appId ${appDetail.appId}`,
    //   ]);
    // }
    Logger.log(
      'fetchListOfPresentationTemplate() method: ends....',
      'PresentationService',
    );

    return templateList;
  }

  async fetchAPresentationTemplate(
    templateId: string,
    appDetail,
  ): Promise<PresentationTemplate> {
    Logger.log(
      'fetchAPresentationTemplate() method: starts....',
      'PresentationService',
    );
    const templateDetail = await this.presentationtempleteReopsitory.findOne({
      appId: appDetail.appId,
      _id: templateId,
    });
    if (!templateDetail || templateDetail == null) {
      throw new NotFoundException([
        `Resource not found`,
        `${templateId} does not belongs to the App id : ${appDetail.appId}`,
      ]);
    }
    Logger.log(
      'fetchAPresentationTemplate() method: ends....',
      'PresentationService',
    );

    return templateDetail;
  }

  async updatePresentationTemplate(
    templateId: string,
    updatePresentationDto: UpdatePresentationDto,
    appDetail,
  ): Promise<PresentationTemplate> {
    Logger.log(
      'updatePresentationTemplate() method: starts....',
      'PresentationService',
    );

    const { domain, name, query } = updatePresentationDto;
    const templateDetail = await this.presentationtempleteReopsitory.findOne({
      appId: appDetail.appId,
      name,
      _id: { $ne: templateId },
    });
    if (templateDetail) {
      throw new BadRequestException([
        `Template name must be unique`,
        `${name} already exists`,
      ]);
    }
    const updatedresult = this.presentationtempleteReopsitory.findOneAndUpdate(
      {
        _id: templateId,
        appId: appDetail.appId,
      },
      {
        domain,
        query,
        name,
        appId: appDetail.appId,
      },
    );
    Logger.log(
      'updatePresentationTemplate() method: ends....',
      'PresentationService',
    );

    return updatedresult;
  }

  async deletePresentationTemplate(
    templateId: string,
    appDetail,
  ): Promise<PresentationTemplate> {
    Logger.log(
      'updatePresentationTemplate() method: starts....',
      'PresentationService',
    );

    let templateDetail = await this.presentationtempleteReopsitory.findOne({
      appId: appDetail.appId,
      _id: templateId,
    });
    if (!templateDetail) {
      throw new NotFoundException([
        `No resource found for templateId ${templateId}`,
      ]);
    }
    templateDetail = await this.presentationtempleteReopsitory.findOneAndDelete(
      {
        appId: appDetail.appId,
        _id: templateId,
      },
    );
    Logger.log(
      'updatePresentationTemplate() method: ends....',
      'PresentationService',
    );

    return templateDetail;
  }
}

@Injectable()
export class PresentationRequestService {
  constructor(
    private readonly presentationtempleteReopsitory: PresentationTemplateRepository,
    private readonly didRepositiory: DidRepository,
    private readonly didMetaRepositiory: DidMetaDataRepo,
    private readonly didService: DidService,
    private readonly config: ConfigService,
    private readonly hidWallet: HidWalletService,
    private readonly didSSIService: DidSSIService,
    private readonly credentialRepository: CredentialRepository,
  ) {}

  /**
   * DID documents of the presentation's credential issuers (and their
   * controllers) that this app can resolve. A DID made with /did/create may
   * not be on chain: resolveDid() then rebuilds its document from the app's
   * own keys. DIDs that resolve to nothing are left for the SDK to report.
   */
  private async resolveIssuerDidDocuments(
    appDetail,
    credentials: Array<any>,
  ): Promise<Array<any>> {
    const getId = (issuer) =>
      typeof issuer === 'string' ? issuer : issuer?.id;
    const queue: string[] = [
      ...new Set(credentials.map((c) => getId(c?.issuer)).filter(Boolean)),
    ] as string[];
    const seen = new Set<string>();
    const documents = [];
    while (queue.length > 0) {
      const did = queue.shift();
      if (seen.has(did)) continue;
      seen.add(did);
      const resolved = await this.didService.resolveDid(appDetail, did);
      const doc = resolved?.didDocument;
      if (!doc || !Array.isArray(doc.verificationMethod)) continue;
      documents.push(doc);
      const controllers = Array.isArray(doc.controller)
        ? doc.controller
        : doc.controller
        ? [doc.controller]
        : [];
      controllers.filter((c) => !seen.has(c)).forEach((c) => queue.push(c));
    }
    return documents;
  }

  /**
   * The SDK's status check is one switch for the whole presentation. Turn it
   * off only when every credential is recorded in this app as issued with
   * registerCredentialStatus: false (credentials from DIDs not on chain are
   * always issued that way). Any other credential keeps the check.
   */
  private async shouldCheckCredentialStatus(
    appDetail,
    credentials: Array<any>,
  ): Promise<boolean> {
    if (credentials.length === 0) return true;
    const records = await Promise.all(
      credentials.map((c) =>
        this.credentialRepository.findOne({
          appId: appDetail.appId,
          credentialId: c?.id,
        }),
      ),
    );
    return !records.every((r) => r && r.registerCredentialStatus === false);
  }

  async createPresentationRequest(
    createPresentationRequestDto: CreatePresentationRequestDto,
    appDetail,
  ) {
    Logger.log(
      'createPresentationRequest() method: starts....',
      'PresentationRequestService',
    );

    const { challenge, did, templateId, expiresTime, callbackUrl } =
      createPresentationRequestDto;
    let presentationTemplete = undefined;
    try {
      presentationTemplete = await this.presentationtempleteReopsitory.findOne({
        appId: appDetail.appId,
        _id: templateId,
      });
    } catch (error) {
      Logger.error(
        `createPresentationRequest() method: Error:${error.message}`,
        'PresentationRequestService',
      );

      throw new BadRequestException([`templeteId : ${templateId} not found`]);
    }

    const body = presentationTemplete;
    body.challenge = challenge;

    const response = {
      id: await generateAppId(),
      from: did,
      created_time: Number(new Date()),
      expires_time: expiresTime,
      reply_url: callbackUrl,
      reply_to: [did],
      body,
    };
    Logger.log(
      'createPresentationRequest() method: ends....',
      'PresentationRequestService',
    );

    return response;
  }
  async createPresentation(
    CreatePresentationDto: CreatePresentationDto,
    appDetail,
  ) {
    Logger.log(
      'createPresentation() method: starts....',
      'PresentationRequestService',
    );

    Logger.log(
      'createPresentation() method: before initializing HypersignVerifiablePresentation and HypersignDID',
      'PresentationRequestService',
    );

    const hypersignVP = new HypersignVerifiablePresentation({
      nodeRestEndpoint: this.config.get('HID_NETWORK_API'),
      nodeRpcEndpoint: this.config.get('HID_NETWORK_RPC'),
      namespace: this.config.get('HID_NETWORK_NAMESPACE') || '',
    });

    const hypersignDID = new HypersignDID({
      nodeRestEndpoint: this.config.get('HID_NETWORK_API'),
      nodeRpcEndpoint: this.config.get('HID_NETWORK_RPC'),
      namespace: this.config.get('HID_NETWORK_NAMESPACE') || '',
    });

    const {
      credentialDocuments,
      holderDid,
      challenge,
      verificationMethodId,
      domain,
    } = CreatePresentationDto;
    Logger.log(
      'createPresentation() method: before calling hypersignVP.generate',
      'PresentationRequestService',
    );

    // TODO:  domain should be concidered
    const unsignedverifiablePresentation = await hypersignVP.generate({
      verifiableCredentials: credentialDocuments as any,
      holderDid: holderDid,
    });
    const { didDocument } = await hypersignDID.resolve({
      did: holderDid,
    });
    if (Object.keys(didDocument).length == 0) {
      const did = await this.didService.resolveDid(appDetail, holderDid);
      Object.assign(didDocument, did.didDocument);
    }

    const verificationMethodIdforAssert =
      verificationMethodId || didDocument.assertionMethod[0];
    Logger.log(
      'createPresentation() method: initialising edv service',
      'PresentationRequestService',
    );
    const didInfo = await this.didRepositiory.findOne({
      appId: appDetail.appId,
      did: verificationMethodIdforAssert.split('#')[0],
    });
    if (!didInfo || didInfo == null) {
      throw new NotFoundException([
        `${verificationMethodIdforAssert} not found`,
        `${verificationMethodIdforAssert} is not owned by the appId ${appDetail.appId}`,
        `Resource not found`,
      ]);
    }
    // Holder Identity: - used for authenticating presentation
    const { edvId, kmsId } = appDetail;
    const appVault = await getAppVault(kmsId, edvId);
    if (
      !didDocument ||
      !Array.isArray(didDocument.verificationMethod) ||
      didDocument.verificationMethod.length === 0
    ) {
      throw new BadRequestException([
        'No verification methods found in the holder did document for assertion.',
      ]);
    }
    const vmWithAssertion = didDocument.verificationMethod.find(
      (vm) => vm.id === verificationMethodIdforAssert,
    );

    const { mnemonic: holderMnemonic } = await appVault.getDecryptedDocument(
      didInfo.kmsId,
    );
    const seed = await this.hidWallet.getSeedFromMnemonic(holderMnemonic);
    let hypersignDid;
    let privateKeyMultibase;
    let signedVerifiablePresentation;

    if (
      vmWithAssertion &&
      vmWithAssertion.type === IKeyType.BabyJubJubKey2021
    ) {
      hypersignDid = await this.didSSIService.initiateHyperSignBJJDidOffline(
        this.config.get('HID_NETWORK_NAMESPACE') || '',
      );
      const keys = await hypersignDid.generateKeys({
        mnemonic: holderMnemonic,
      });
      privateKeyMultibase = keys.privateKeyMultibase;
      Logger.log(
        'createPresentation() method: before calling hypersignVP.sign for bjj',
        'PresentationRequestService',
      );
      signedVerifiablePresentation = await hypersignVP.bjjVp.sign({
        presentation: unsignedverifiablePresentation as IVerifiablePresentation,
        // holderDid,
        holderDidDocSigned: didDocument as any,
        verificationMethodId: verificationMethodIdforAssert,
        challenge,
        domain,
        privateKeyMultibase,
      });
    } else {
      hypersignDid = new HypersignDID();
      const keys = await hypersignDid.generateKeys({ seed });
      privateKeyMultibase = keys.privateKeyMultibase;
      Logger.log(
        'createPresentation() method: before calling hypersignVP.sign',
        'PresentationRequestService',
      );
      signedVerifiablePresentation = await hypersignVP.sign({
        presentation: unsignedverifiablePresentation as IVerifiablePresentation,
        // holderDid,
        holderDidDocSigned: didDocument as any,
        domain,
        verificationMethodId: verificationMethodIdforAssert,
        challenge,
        privateKeyMultibase,
      });
      Logger.log(
        'createPresentation() method: ends....',
        'PresentationRequestService',
      );
    }
    return { presentation: signedVerifiablePresentation };
  }

  async verifyPresentation(presentations: VerifyPresentationDto, appDetail) {
    Logger.log(
      'verifyPresentation() method: starts....',
      'PresentationRequestService',
    );

    Logger.log(
      'verifyPresentation() method:before initialising HypersignVerifiablePresentation',
      'PresentationRequestService',
    );

    const hypersignVP = new HypersignVerifiablePresentation({
      nodeRestEndpoint: this.config.get('HID_NETWORK_API'),
      nodeRpcEndpoint: this.config.get('HID_NETWORK_RPC'),
      namespace: this.config.get('HID_NETWORK_NAMESPACE') || '',
    });
    const { presentation } = presentations;

    const holderDid = presentation['holder'];
    const issuerDid = presentation['verifiableCredential'][0]['issuer'];
    const challenge = presentation['proof']['challenge'];
    const type = presentation['proof']['type'];
    const domain = presentation['proof']['domain'];

    Logger.log(
      'verifyPresentation() method:before calling  hypersignVP.verify',
      'PresentationRequestService',
    );
    const holderDidResolved = await this.didService.resolveDid(
      appDetail,
      holderDid,
    );
    const credentials: Array<any> = Array.isArray(
      presentation['verifiableCredential'],
    )
      ? presentation['verifiableCredential']
      : [presentation['verifiableCredential']];
    const issuerDidDocuments = await this.resolveIssuerDidDocuments(
      appDetail,
      credentials,
    );
    const credentialStatusCheck = await this.shouldCheckCredentialStatus(
      appDetail,
      credentials,
    );

    let verifiedPresentationDetail;
    const holderVerificationMethodId =
      presentations.holderVerificationMethodId || holderDid + '#key-1';
    const issuerVerificationMethodId =
      presentations.issuerVerificationMethodId || issuerDid + '#key-1';
    if (type === 'BJJSignature2021') {
      verifiedPresentationDetail = await hypersignVP.bjjVp.verify({
        signedPresentation: presentation as any,
        issuerDid,
        holderDidDocSigned: holderDidResolved.didDocument,
        holderVerificationMethodId: holderVerificationMethodId,
        issuerVerificationMethodId: issuerVerificationMethodId,
        issuerDidDocuments,
        credentialStatusCheck,
        challenge,
        domain,
      });
    } else {
      // holderDidResolved.didDocument.verificationMethod[0].publicKeyMultibase='z6MkuX5ydorS9Hyf6J1Yu4tKPvzLwUpe6TVfATXqn17SvJA4'
      verifiedPresentationDetail = await hypersignVP.verify({
        signedPresentation: presentation as any,
        issuerDid,
        domain,
        holderDidDocSigned: holderDidResolved.didDocument,
        holderVerificationMethodId: holderVerificationMethodId,
        issuerVerificationMethodId: issuerVerificationMethodId,
        issuerDidDocuments,
        credentialStatusCheck,
        challenge,
      });
    }

    Logger.log(
      'verifyPresentation() method: ends....',
      'PresentationRequestService',
    );

    return verifiedPresentationDetail;
  }
}
